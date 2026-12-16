require('dotenv').config();

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const puppeteer = require('puppeteer'); // instead of puppeteer-core
//const puppeteer = require('puppeteer-core');
const { generateVoucherQr } = require('./helpers/qrCode');
const { getVoucherThemeKey, getVoucherTheme, getUrduFontData } = require('./helpers/voucherThemes');
const { buildPassengerFlightData, normalizePassengerFlightValue } = require('./helpers/passengerFlights');
const { formatHotelDate, normalizeHotelDate, calculateHotelNights } = require('../../services/hotelDates');

const { vouchers, 
    customers, 
    hotels, 
    transports, 
    notes, 
    agencies, 
    foreignAgencies, 
    voucherFormats  } = require('./../../database/models');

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

function getVerifiedImagePath(ejsPath = '') {
    if (ejsPath.includes('crm2')) return 'images/verified.jpeg';
    if (ejsPath.includes('meem2')) return 'images/verified2.png';
    return null;
}

function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
}

function normalizeFingerprintValue(value) {
    if (typeof value === 'string') {
        const normalized = value.trim();
        return normalized === '' ? null : normalized;
    }

    if (Array.isArray(value)) {
        const normalized = value.map(item => normalizeFingerprintValue(item));
        while (normalized.length && normalized[normalized.length - 1] === null) normalized.pop();
        return normalized.length ? normalized : null;
    }

    if (value && typeof value === 'object') {
        const normalized = {};
        for (const key of Object.keys(value).sort()) {
            const item = normalizeFingerprintValue(value[key]);
            if (item !== null && item !== undefined) normalized[key] = item;
        }
        return Object.keys(normalized).length ? normalized : null;
    }

    return value == null ? null : value;
}

async function addVoucherController(req, res, next) {
    const t = await vouchers.sequelize.transaction();
    const createRequestId = String(
        req.body.createRequestId || req.get('Idempotency-Key') || ''
    ).trim().slice(0, 64);
    // Output format/theme are presentation choices, not voucher details. They
    // must not allow the same business data to create another voucher.
    const {
        createRequestId: ignoredRequestId,
        voucherFormatsId: ignoredVoucherFormat,
        linkVoucherFormatsId: ignoredLinkVoucherFormat,
        pdfTheme: ignoredPdfTheme,
        linkTheme: ignoredLinkTheme,
        ...voucherDetails
    } = req.body;
    const normalizedVoucherDetails = normalizeFingerprintValue(voucherDetails) || {};
    const detailsFingerprint = crypto
        .createHash('sha256')
        .update(stableStringify(normalizedVoucherDetails))
        .digest('hex');

    try {
        // Replaying a timed-out create request must reuse its voucher.
        if (createRequestId) {
            const existingVoucher = await vouchers.findOne({
                where: { createRequestId },
                transaction: t
            });

            if (existingVoucher) {
                await t.rollback();
                return res.redirect(303, `/voucher/download/${existingVoucher.id}`);
            }
        }

        const duplicateVoucher = await vouchers.findOne({
            where: { detailsFingerprint },
            transaction: t
        });
        if (duplicateVoucher) {
            await t.rollback();
            return res.status(409).json({
                error: `Voucher with the same details is already created (${duplicateVoucher.voucherNo})`
            });
        }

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

        // ==============================
        // 1️⃣ CREATE VOUCHER
        // ==============================
        const voucher = await vouchers.create({
            createRequestId: createRequestId || null,
            detailsFingerprint,
            linkVoucherFormatsId: req.body.linkVoucherFormatsId,
            voucherFormatsId: req.body.voucherFormatsId,
            pdfTheme: getVoucherThemeKey(req.body.pdfTheme),
            linkTheme: getVoucherThemeKey(req.body.linkTheme),
            companyId: req.body.companyId,
            foreignCompanyId: req.body.foreignCompanyId,
            packageNumber: req.body.packageNumber === '' ? null : Number(req.body.packageNumber) || null,
            packageName: req.body.packageName?.trim() || null,
            voucherNo: `UB-${Math.floor(100000 + Math.random() * 900000)}`,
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
            arrivalFlightLandingTime: req.body.arrivalFlightLandingTime
        }, { transaction: t });

        const voucherId = voucher.id;
        console.log(`voucherId: ${voucherId}`);

        // ==============================
        // 2️⃣ CUSTOMERS
        // ==============================
        if (Array.isArray(req.body.customerName)) {
            const customersData = req.body.customerName.map((name, i) => {
                const gender = req.body.customerGender?.[i];
                if (!['male', 'female', 'infant', 'children'].includes(gender)) {
                    throw new Error(`Invalid gender at index ${i}`);
                }
                return {
                    customerName: name?.trim(),
                    customerPassport: req.body.customerPassport?.[i]?.trim() || null,
                    customerVisa: req.body.customerVisa?.[i]?.trim() || null,
                    customerGender: gender,
                    customerPNR: req.body.customerPNR?.[i]?.trim() || null,
                    departureFlightDate: req.body.customerDepartureFlightDate?.[i] || null,
                    departureFlightNo: req.body.customerDepartureFlightNo?.[i]?.trim() || null,
                    departureFlightFromCity: req.body.customerDepartureFlightFromCity?.[i]?.trim() || null,
                    departureFlightToCity: req.body.customerDepartureFlightToCity?.[i]?.trim() || null,
                    departureFlightTakeOffTime: normalizePassengerFlightValue('departureFlightTakeOffTime', req.body.customerDepartureFlightTakeOffTime?.[i]) || null,
                    departureFlightLandingTime: normalizePassengerFlightValue('departureFlightLandingTime', req.body.customerDepartureFlightLandingTime?.[i]) || null,
                    arrivalFlightDate: req.body.customerArrivalFlightDate?.[i] || null,
                    arrivalFlightNo: req.body.customerArrivalFlightNo?.[i]?.trim() || null,
                    arrivalFlightFromCity: req.body.customerArrivalFlightFromCity?.[i]?.trim() || null,
                    arrivalFlightToCity: req.body.customerArrivalFlightToCity?.[i]?.trim() || null,
                    arrivalFlightTakeOffTime: normalizePassengerFlightValue('arrivalFlightTakeOffTime', req.body.customerArrivalFlightTakeOffTime?.[i]) || null,
                    arrivalFlightLandingTime: normalizePassengerFlightValue('arrivalFlightLandingTime', req.body.customerArrivalFlightLandingTime?.[i]) || null,
                    voucherId
                };
            });
            await customers.bulkCreate(customersData, { transaction: t });
        }

        // ==============================
        // 3️⃣ HOTELS
        // ==============================
        if (Array.isArray(req.body.hotelName)) {
            const hotelsData = req.body.hotelName.map((name, i) => ({
                hotelName: name?.trim(),
                confirmationNo: `CONF-${voucherId}-${Date.now()}-${i+1}`,
                city: req.body.hotelCity?.[i]?.trim() || null,
                roomType: req.body.hotelRoomType?.[i]?.trim() || null,
                mealPlan: req.body.hotelMealPlan?.[i] || 'RO',
                checkInDate: normalizeHotelDate(req.body.hotelCheckin?.[i]),
                checkOutDate: normalizeHotelDate(req.body.hotelCheckout?.[i]),
                noOfNights: calculateHotelNights(req.body.hotelCheckin?.[i], req.body.hotelCheckout?.[i]),
                voucherId
            }));
            await hotels.bulkCreate(hotelsData, { transaction: t });
        }

        // ==============================
        // 4️⃣ TRANSPORTS
        // ==============================
        if (Array.isArray(req.body.transportRoute)) {
            const transportData = req.body.transportRoute.map((route, i) => ({
                route: route?.trim(),
                type: req.body.transportType?.[i]?.trim() || null,
                rate: ['private car', 'economy bus'].includes((req.body.transportType?.[i] || '').trim().toLowerCase())
                    ? Math.max(Number(req.body.transportRate?.[i]) || 0, 0)
                    : null,
                voucherId
            }));
            await transports.bulkCreate(transportData, { transaction: t });
        }

        // ==============================
        // 5️⃣ NOTES
        // ==============================
        if (req.body.vouchernotes?.trim()) {
            await notes.create({
                content: req.body.vouchernotes.trim(),
                voucherId
            }, { transaction: t });
        }

        // ==============================
        // COMMIT
        // ==============================
        await t.commit();

        // ==============================
        // FETCH FULL VOUCHER DATA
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

        if (!voucherData?.voucherFormat?.ejsPath) {
            return res.status(400).json({ error: 'Selected download voucher format is not available' });
        }

        // The shared download controller handles flight-group pages and QR targets.
        return res.redirect(303, `/voucher/download/${voucherId}`);


        const formatDate = (date) => date ? new Date(date).toISOString().split('T')[0] : '';

        const getBase64Image = async (imagePath) => {
            if (!imagePath) return null;
            try {
                let cleanPath = imagePath.replace(/^\/+/, '').replace(/^public\//, '');
                const fullPath = path.join(__dirname, '../..', 'public', cleanPath);
                const file = await fs.promises.readFile(fullPath);
                const ext = path.extname(fullPath).substring(1);
                return `data:image/${ext};base64,${file.toString('base64')}`;
            } catch (err) {
                console.error('Image load error:', imagePath);
                return null;
            }
        };

        // ==============================
        // PREPARE EJS DATA
        // ==============================
        const isKtpFormat = voucherData.voucherFormat?.ejsPath?.toLowerCase().includes('ktp');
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
        packageType: voucherData.packageName,
    },
    company: {
        name: voucherData.company?.name,
        email: voucherData.company?.email,
        phone: voucherData.company?.phone,
        address: voucherData.company?.address,
        logo: await getBase64Image(voucherData.company?.image),
    },
    foreignCompany: {
        name: voucherData.foreignCompany?.name,
        email: voucherData.foreignCompany?.email,
        phone: voucherData.foreignCompany?.phone,
        address: voucherData.foreignCompany?.address,
        logo: await getBase64Image(voucherData.foreignCompany?.image),
    },
    transports: voucherData.transports.map(t => ({
        type: t.type,
        route: t.route,
        rate: t.rate,
    })),
    familyHead: voucherData.customers[0]?.customerName || '',
    customers: voucherData.customers.map(c => ({
        name: c.customerName,
        gender: c.customerGender,
        passport: c.customerPassport,
        visaNumber: c.customerVisa,
        pnr: c.customerPNR,
        departureFlight: {
            date: formatDate(c.departureFlightDate), flightNo: c.departureFlightNo,
            fromCity: c.departureFlightFromCity, toCity: c.departureFlightToCity,
            takeoff: c.departureFlightTakeOffTime, landing: c.departureFlightLandingTime
        },
        arrivalFlight: {
            date: formatDate(c.arrivalFlightDate), flightNo: c.arrivalFlightNo,
            fromCity: c.arrivalFlightFromCity, toCity: c.arrivalFlightToCity,
            takeoff: c.arrivalFlightTakeOffTime, landing: c.arrivalFlightLandingTime
        }
    })),
    hotels: voucherData.hotels.map(h => ({
        name: h.hotelName,
        confirmNo: h.confirmationNo,
        city: h.city,
        roomType: h.roomType,
        mealPlan: h.mealPlan,
        checkIn: formatHotelDate(h.checkInDate),
        checkOut: formatHotelDate(h.checkOutDate),
        nights: h.noOfNights
    })),
    passengerFlights: passengerFlightData.passengerFlights,
    departureFlight: passengerFlightData.departureFlight,
    arrivalFlight: passengerFlightData.arrivalFlight,
    notes: voucherData.notes.map(n => n.content).join('\n'),
    qrImage: qrImage,
    urduInstructionsImage: await getBase64Image('/images/ktp-urdu-instructions.jpg'),
    theme: getVoucherTheme(voucherData.pdfTheme),
    urduFontData: getUrduFontData(),
    verifiedImage: await getBase64Image(getVerifiedImagePath(voucherData.voucherFormat.ejsPath))
};

        // ==============================
// GENERATE PDF FROM EJS USING PUPPETEER
// ==============================
const ejsFilePath = path.join(__dirname, '../..', voucherData.voucherFormat.ejsPath);

// Render EJS to HTML
const html = await ejs.renderFile(ejsFilePath, ejsData, { async: true });
if (!html || html.trim().length === 0) {
    throw new Error('Rendered HTML is empty. Check EJS path and data.');
}

// Launch Puppeteer
const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_PATH, // Ensure correct path
    headless: true,
    protocolTimeout: 300000,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
});

const page = await browser.newPage();
page.setDefaultTimeout(300000);
page.setDefaultNavigationTimeout(300000);

await page.setViewport({ width: 1200, height: 1600 }); // viewport first

// Set HTML content and wait for network idle
await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 300000 });

// Wait for all images and fonts to load
await page.evaluate(async () => {
    const imgs = Array.from(document.images);
    await Promise.all(imgs.map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; })));
    await document.fonts.ready;
});

// Extra safety wait
//await page.waitForTimeout(1000); // 1 second

// Optional: save screenshot to debug
// await page.screenshot({ path: `voucher_debug_${voucherId}.png`, fullPage: true });

const pdfBuffer = await page.pdf({
    format: 'A4',
    printBackground: true,
    margin: { top: '5mm', bottom: '5mm', left: '5mm', right: '5mm' }
});

await browser.close();

// Send PDF response

res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${buildVoucherPdfFilename(voucherData.customers)}"`,
    'Content-Length': pdfBuffer.length
});

// Use end instead of send
return res.end(Buffer.from(pdfBuffer), 'binary');

    } catch (error) {
        // The unique index arbitrates concurrent retries with the same key.
        if (createRequestId && error.name === 'SequelizeUniqueConstraintError') {
            try { if (!t.finished) await t.rollback(); } catch (_) {}
            const existingVoucher = await vouchers.findOne({ where: { createRequestId } });
            if (existingVoucher) {
                return res.redirect(303, `/voucher/download/${existingVoucher.id}`);
            }

            const duplicateVoucher = await vouchers.findOne({ where: { detailsFingerprint } });
            if (duplicateVoucher) {
                return res.status(409).json({
                    error: `Voucher with the same details is already created (${duplicateVoucher.voucherNo})`
                });
            }
        }

        if (t.finished !== 'commit' && !t.finished) await t.rollback();
        next(error);
    }
}

module.exports = addVoucherController;
