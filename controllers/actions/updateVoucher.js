require('dotenv').config();
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const puppeteer = require('puppeteer');
const { generateVoucherQr } = require('./helpers/qrCode');
const { getVoucherThemeKey, getVoucherTheme, getUrduFontData } = require('./helpers/voucherThemes');
const { buildPassengerFlightData, normalizeFlightValue, normalizePassengerFlightValue } = require('./helpers/passengerFlights');
const { getExpiryHours, isVoucherExpired } = require('../../services/voucherExpiryScheduler');
const { formatHotelDate, normalizeHotelDate, calculateHotelNights } = require('../../services/hotelDates');
const { vouchers, customers, hotels, transports, notes, agencies, foreignAgencies, voucherFormats } = require('./../../database/models');

function getFamilyHeadName(customerList = []) {
    const familyHead = customerList.find(
        (customer) => customer.customerGender?.toLowerCase() === 'male'
    );

    return (familyHead || customerList[0])?.customerName || 'voucher';
}

function buildVoucherPdfFilename(customerList = []) {
    const passengerName = getFamilyHeadName(customerList)
        .trim()
        .replace(/\s+/g, '_')
        .replace(/[^a-zA-Z0-9_-]/g, '');

    return `${passengerName || 'passenger'}.pdf`;
}

const passengerFlightFields = {
    departure: ['departureFlightDate', 'departureFlightNo', 'departureFlightFromCity', 'departureFlightToCity', 'departureFlightTakeOffTime', 'departureFlightLandingTime'],
    arrival: ['arrivalFlightDate', 'arrivalFlightNo', 'arrivalFlightFromCity', 'arrivalFlightToCity', 'arrivalFlightTakeOffTime', 'arrivalFlightLandingTime']
};

function comparableFlightValue(field, value) {
    if (value === null || value === undefined || value === '') return '';
    if (field.endsWith('Date')) {
        if (value instanceof Date) return value.toISOString().split('T')[0];
        return String(value).split(/[T ]/)[0];
    }
    return String(value);
}

function passengerFlightFollowsGeneral(customer, voucher, fields) {
    return fields.every(field => {
        const passengerValue = comparableFlightValue(field, customer?.[field]);
        const voucherValue = comparableFlightValue(field, voucher?.[field]);
        return passengerValue === '' || passengerValue === voucherValue;
    });
}

function generalFlightValues(voucherFields, fields) {
    return Object.fromEntries(fields.map(field => [field, voucherFields[field]]));
}

function getVerifiedImagePath(ejsPath = '') {
    if (ejsPath.includes('crm2')) return 'images/verified.jpeg';
    if (ejsPath.includes('meem2')) return 'images/verified2.png';
    return null;
}

async function updateVoucherController(req, res, next) {
    const t = await vouchers.sequelize.transaction();
    try {
        const { id } = req.params;
        const voucher = await vouchers.findByPk(id, { transaction: t });
        if (!voucher) return res.status(404).json({ error: 'Voucher not found' });

        const existingCustomers = await customers.findAll({
            where: { voucherId: voucher.id },
            order: [['id', 'ASC']],
            transaction: t
        });

        const selectedVoucherFormat = await voucherFormats.findOne({
            where: { id: req.body.voucherFormatsId, name: 'DOWNLOAD_FORMAT' },
            transaction: t
        });
        const selectedLinkVoucherFormat = await voucherFormats.findOne({
            where: { id: req.body.linkVoucherFormatsId, name: 'LINK_FORMAT' },
            transaction: t
        });

        if (!selectedVoucherFormat || !selectedLinkVoucherFormat) {
            await t.rollback();
            return res.status(400).json({ error: 'Invalid voucher format selected' });
        }

        let status = ['active', 'inactive'].includes(req.body.status)
            ? req.body.status
            : voucher.status;

        // Re-activating a voucher is allowed only while the updated departure
        // date/time is still inside the configured expiry window.
        if (status === 'active') {
            const expiryHours = await getExpiryHours();
            if (isVoucherExpired({
                departureFlightDate: req.body.departureFlightDate,
                departureFlightTakeOffTime: req.body.departureFlightTakeOffTime
            }, expiryHours)) {
                status = 'inactive';
            }
        }

        // ==============================
        // 1️⃣ UPDATE VOUCHER FIELDS
        // ==============================
        await voucher.update({
            companyId: req.body.companyId,
            foreignCompanyId: req.body.foreignCompanyId,
            packageNumber: req.body.packageNumber === '' ? null : Number(req.body.packageNumber) || null,
            packageName: req.body.packageName?.trim() || null,
            status,
            departureFlightDate: req.body.departureFlightDate,
            departureFlightNo: req.body.departureFlightNo,
            departureFlightFromCity: req.body.departureFlightFromCity,
            departureFlightToCity: req.body.departureFlightToCity,
            departureFlightTakeOffTime: req.body.departureFlightTakeOffTime,
            departureFlightLandingTime: req.body.departureFlightLandingTime,
            arrivalFlightDate: req.body.arrivalFlightDate,
            arrivalFlightNo: req.body.arrivalFlightNo,
            arrivalFlightFromCity: req.body.arrivalFlightFromCity,
            arrivalFlightToCity: req.body.arrivalFlightToCity,
            arrivalFlightTakeOffTime: req.body.arrivalFlightTakeOffTime,
            arrivalFlightLandingTime: req.body.arrivalFlightLandingTime,
            voucherFormatsId: req.body.voucherFormatsId,
            linkVoucherFormatsId: req.body.linkVoucherFormatsId,
            pdfTheme: getVoucherThemeKey(req.body.pdfTheme),
            linkTheme: getVoucherThemeKey(req.body.linkTheme)
        }, { transaction: t });

        const voucherId = voucher.id;

        // ==============================
        // 2️⃣ CUSTOMERS
        // ==============================
        if (Array.isArray(req.body.customers)) {
            await customers.destroy({ where: { voucherId }, transaction: t });

            const updatedGeneralFlight = {
                ...generalFlightValues(req.body, passengerFlightFields.departure),
                ...generalFlightValues(req.body, passengerFlightFields.arrival)
            };

            const validGenders = ['male', 'female', 'infant', 'children'];
            const customersData = req.body.customers.map((c, index) => {
                const previousCustomer = existingCustomers[index];
                const departureFollowsGeneral = passengerFlightFollowsGeneral(previousCustomer, voucher, passengerFlightFields.departure);
                const arrivalFollowsGeneral = passengerFlightFollowsGeneral(previousCustomer, voucher, passengerFlightFields.arrival);
                const departureFlight = departureFollowsGeneral
                    ? generalFlightValues(updatedGeneralFlight, passengerFlightFields.departure)
                    : Object.fromEntries(passengerFlightFields.departure.map(field => [field, c[field] || null]));
                const arrivalFlight = arrivalFollowsGeneral
                    ? generalFlightValues(updatedGeneralFlight, passengerFlightFields.arrival)
                    : Object.fromEntries(passengerFlightFields.arrival.map(field => [field, c[field] || null]));

                return {
                customerName: c.customerName?.trim() || 'Unknown',
                customerPassport: c.customerPassport?.trim() || null,
                customerVisa: c.customerVisa?.trim() || null,
                customerGender: validGenders.includes(c.customerGender) ? c.customerGender : 'male', // default male
                customerPNR: c.customerPNR?.trim() || null,
                departureFlightDate: departureFlight.departureFlightDate || null,
                departureFlightNo: departureFlight.departureFlightNo?.trim() || null,
                departureFlightFromCity: departureFlight.departureFlightFromCity?.trim() || null,
                departureFlightToCity: departureFlight.departureFlightToCity?.trim() || null,
                departureFlightTakeOffTime: normalizePassengerFlightValue('departureFlightTakeOffTime', departureFlight.departureFlightTakeOffTime) || null,
                departureFlightLandingTime: normalizePassengerFlightValue('departureFlightLandingTime', departureFlight.departureFlightLandingTime) || null,
                arrivalFlightDate: arrivalFlight.arrivalFlightDate || null,
                arrivalFlightNo: arrivalFlight.arrivalFlightNo?.trim() || null,
                arrivalFlightFromCity: arrivalFlight.arrivalFlightFromCity?.trim() || null,
                arrivalFlightToCity: arrivalFlight.arrivalFlightToCity?.trim() || null,
                arrivalFlightTakeOffTime: normalizePassengerFlightValue('arrivalFlightTakeOffTime', arrivalFlight.arrivalFlightTakeOffTime) || null,
                arrivalFlightLandingTime: normalizePassengerFlightValue('arrivalFlightLandingTime', arrivalFlight.arrivalFlightLandingTime) || null,
                voucherId
                };
            });
            await customers.bulkCreate(customersData, { transaction: t });
        }

        // ==============================
        // 3️⃣ HOTELS
        // ==============================
        if (Array.isArray(req.body.hotels)) {
            const existingHotelRows = await hotels.findAll({
                where: { voucherId },
                attributes: ['confirmationNo'],
                order: [['id', 'ASC']],
                transaction: t
            });
            await hotels.destroy({ where: { voucherId }, transaction: t });
            const hotelsData = req.body.hotels.map((h, i) => ({
                hotelName: h.hotelName?.trim() || `Hotel ${i+1}`,
                city: h.city?.trim() || null,
                roomType: h.roomType?.trim() || null,
                mealPlan: h.mealPlan?.trim() || 'RO',
                confirmationNo: h.confirmationNo?.trim() || existingHotelRows[i]?.confirmationNo || `CONF-${voucherId}-${Date.now()}-${i+1}`,
                checkInDate: normalizeHotelDate(h.checkInDate),
                checkOutDate: normalizeHotelDate(h.checkOutDate),
                noOfNights: calculateHotelNights(h.checkInDate, h.checkOutDate),
                voucherId
            }));
            await hotels.bulkCreate(hotelsData, { transaction: t });
        }

        // ==============================
        // 4️⃣ TRANSPORTS
        // ==============================
        if (Array.isArray(req.body.transports)) {
            await transports.destroy({ where: { voucherId }, transaction: t });
            const transportsData = req.body.transports.map(tObj => ({
                route: tObj.route?.trim() || 'Unknown Route',
                type: tObj.type?.trim() || null,
                rate: ['private car', 'economy bus'].includes((tObj.type || '').trim().toLowerCase())
                    ? Math.max(Number(tObj.rate) || 0, 0)
                    : null,
                voucherId
            }));
            await transports.bulkCreate(transportsData, { transaction: t });
        }

        // ==============================
        // 5️⃣ NOTES
        // ==============================
        await notes.destroy({ where: { voucherId }, transaction: t });
        if (Array.isArray(req.body.notes)) {
            const notesData = req.body.notes.map(n => ({ content: n.content?.trim() || '', voucherId }));
            await notes.bulkCreate(notesData, { transaction: t });
        }

        await t.commit();

        // ==============================
        // 6️⃣ FETCH FULL UPDATED VOUCHER
        // ==============================
        const voucherData = await vouchers.findOne({
            where: { id: voucherId },

            // ====================== Include related tables ======================
            include: [
                // HasMany relations
                { 
                    model: customers, 
                    as: 'customers',
                    attributes: ['id', 'customerName', 'customerPassport', 'customerVisa', 'customerGender', 'customerPNR', 'departureFlightDate', 'departureFlightNo', 'departureFlightFromCity', 'departureFlightToCity', 'departureFlightTakeOffTime', 'departureFlightLandingTime', 'arrivalFlightDate', 'arrivalFlightNo', 'arrivalFlightFromCity', 'arrivalFlightToCity', 'arrivalFlightTakeOffTime', 'arrivalFlightLandingTime', 'voucherId', 'createdAt', 'updatedAt']
                },
                { 
                    model: hotels, 
                    as: 'hotels',
                    attributes: ['id', 'voucherId', 'hotelName', 'confirmationNo', 'city', 'roomType', 'mealPlan', 'checkInDate', 'checkOutDate', 'noOfNights', 'createdAt', 'updatedAt']
                },
                { 
                    model: transports, 
                    as: 'transports',
                    attributes: ['id', 'type', 'route', 'rate', 'voucherId', 'createdAt', 'updatedAt']
                },
                { 
                    model: notes, 
                    as: 'notes',
                    attributes: ['id', 'content', 'voucherId', 'createdAt', 'updatedAt']
                },

                // BelongsTo relations
                { 
                    model: agencies, 
                    as: 'company',       // companyId
                    attributes: ['id', 'name', 'image', 'address', 'phone', 'email', 'createdAt', 'updatedAt']
                },
                { 
                    model: foreignAgencies, 
                    as: 'foreignCompany', // foreignCompanyId
                    attributes: ['id', 'name', 'image', 'address', 'phone', 'email', 'createdAt', 'updatedAt']
                },
                { 
                    model: voucherFormats, 
                    as: 'voucherFormat', // voucherFormatsId
                    attributes: ['id', 'name', 'ejsPath', 'createdAt', 'updatedAt']
                },
                { 
                    model: voucherFormats, 
                    as: 'linkVoucherFormat', // linkVoucherFormatsId
                    attributes: ['id', 'name', 'ejsPath', 'createdAt', 'updatedAt']
                }
            ]
        });

        // The shared download controller handles flight-group pages and QR targets.
        return res.redirect(303, `/voucher/download/${voucherId}`);

        // ==============================
        // 7️⃣ GENERATE PDF
        // ==============================
        const formatDate = (date) => date ? new Date(date).toISOString().split('T')[0] : '';
        const getBase64Image = async (imgPath) => {
            if (!imgPath) return null;
            try {
                const fullPath = path.join(__dirname, '../..', 'public', imgPath.replace(/^\/+/, '').replace(/^public\//, ''));
                const file = await fs.promises.readFile(fullPath);
                const ext = path.extname(fullPath).substring(1);
                return `data:image/${ext};base64,${file.toString('base64')}`;
            } catch { return null; }
        };

        const updateFormatPath = voucherData.voucherFormat?.ejsPath?.toLowerCase() || '';
        const isKtpFormat = updateFormatPath.includes('ktp');
        const isKtp3Format = updateFormatPath.includes('ktp3');
        const qrImage = await generateVoucherQr(
            voucherId,
            isKtpFormat ? voucherData.customers.map(customer => String(customer.id)) : [],
            { shortUrl: isKtpFormat }
        );
        const passengerFlightData = buildPassengerFlightData(voucherData.customers, {
            flightNo: voucherData.departureFlightNo, date: formatDate(voucherData.departureFlightDate),
            fromCity: voucherData.departureFlightFromCity, toCity: voucherData.departureFlightToCity,
            takeoff: voucherData.departureFlightTakeOffTime, landing: voucherData.departureFlightLandingTime
        }, {
            flightNo: voucherData.arrivalFlightNo, date: formatDate(voucherData.arrivalFlightDate),
            fromCity: voucherData.arrivalFlightFromCity, toCity: voucherData.arrivalFlightToCity,
            takeoff: voucherData.arrivalFlightTakeOffTime, landing: voucherData.arrivalFlightLandingTime
        });

        const ejsData = {
            voucher: {
                voucherNo: voucherData.voucherNo,
                date: formatDate(voucherData.departureFlightDate),
                package: voucherData.packageNumber,
                packageType: voucherData.packageName
            },
            company: {
                name: voucherData.company?.name,
                email: voucherData.company?.email,
                phone: voucherData.company?.phone,
                address: voucherData.company?.address,
                imagePath: voucherData.company?.image,
                logo: await getBase64Image(voucherData.company?.image),
            },
            foreignCompany: {
                name: voucherData.foreignCompany?.name,
                email: voucherData.foreignCompany?.email,
                phone: voucherData.foreignCompany?.phone,
                address: voucherData.foreignCompany?.address,
                imagePath: voucherData.foreignCompany?.image,
                logo: await getBase64Image(voucherData.foreignCompany?.image)
            },
            transports: voucherData.transports.map(t => ({ type: t.type, route: t.route, rate: t.rate })),
            familyHead: voucherData.customers[0]?.customerName || '',
            customers: voucherData.customers.map(c => ({
                name: c.customerName, gender: c.customerGender, passport: c.customerPassport, visaNumber: c.customerVisa, pnr: c.customerPNR,
                departureFlight: { date: formatDate(c.departureFlightDate), flightNo: c.departureFlightNo, fromCity: c.departureFlightFromCity, toCity: c.departureFlightToCity, takeoff: c.departureFlightTakeOffTime, landing: c.departureFlightLandingTime },
                arrivalFlight: { date: formatDate(c.arrivalFlightDate), flightNo: c.arrivalFlightNo, fromCity: c.arrivalFlightFromCity, toCity: c.arrivalFlightToCity, takeoff: c.arrivalFlightTakeOffTime, landing: c.arrivalFlightLandingTime }
            })),
            hotels: voucherData.hotels.map(h => ({
                name: h.hotelName, confirmNo: h.confirmationNo, city: h.city, roomType: h.roomType, mealPlan: h.mealPlan,
                checkIn: formatHotelDate(h.checkInDate), checkOut: formatHotelDate(h.checkOutDate), nights: h.noOfNights
            })),
            passengerFlights: passengerFlightData.passengerFlights,
            departureFlight: isKtp3Format ? {
                date: formatDate(voucherData.departureFlightDate),
                flightNo: voucherData.departureFlightNo,
                fromCity: voucherData.departureFlightFromCity,
                toCity: voucherData.departureFlightToCity,
                takeoff: voucherData.departureFlightTakeOffTime,
                landing: voucherData.departureFlightLandingTime
            } : passengerFlightData.departureFlight,
            arrivalFlight: isKtp3Format ? {
                date: formatDate(voucherData.arrivalFlightDate),
                flightNo: voucherData.arrivalFlightNo,
                fromCity: voucherData.arrivalFlightFromCity,
                toCity: voucherData.arrivalFlightToCity,
                takeoff: voucherData.arrivalFlightTakeOffTime,
                landing: voucherData.arrivalFlightLandingTime
            } : passengerFlightData.arrivalFlight,
            notes: voucherData.notes.map(n => n.content).join('\n'),
            qrImage,
            urduInstructionsImage: await getBase64Image('/images/ktp-urdu-instructions.jpg'),
            theme: getVoucherTheme(voucherData.pdfTheme),
            urduFontData: getUrduFontData(),
            verifiedImage: await getBase64Image(getVerifiedImagePath(voucherData.voucherFormat.ejsPath))
        };

        const html = await ejs.renderFile(path.join(__dirname, '../..', voucherData.voucherFormat.ejsPath), ejsData, { async: true });
        const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, protocolTimeout: 300000, args: ['--no-sandbox','--disable-setuid-sandbox'] });
        const page = await browser.newPage();
        page.setDefaultTimeout(300000);
        page.setDefaultNavigationTimeout(300000);
        await page.setViewport({ width: 1200, height: 1600 });
        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 300000 });
        await page.evaluate(async () => { const imgs = Array.from(document.images); await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; }))); await document.fonts.ready; });
        const pdfBuffer = await page.pdf({ format: 'A4', printBackground: true, margin: { top:'5mm', bottom:'5mm', left:'5mm', right:'5mm' } });
        await browser.close();

        res.set({
            'Content-Type':'application/pdf',
            'Content-Disposition': `attachment; filename="${buildVoucherPdfFilename(voucherData.customers)}"`,
            'Content-Length': pdfBuffer.length
        });
        return res.end(Buffer.from(pdfBuffer), 'binary');

    } catch (err) {
        if (t.finished !== 'commit') await t.rollback();
        next(err);
    }
}

module.exports = updateVoucherController;
