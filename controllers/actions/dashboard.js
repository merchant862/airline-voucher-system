const { Op } = require('sequelize');
const { vouchers, customers } = require('../../database/models');

function getPassengerName(customerList = []) {
  if (!customerList.length) return '';

  const familyHead = customerList.find(
    (customer) => customer.customerGender?.toLowerCase() === 'male'
  );

  return (familyHead || customerList[0]).customerName || '';
}

function formatPakistanDate(value) {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

const listVouchersController = async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = 5;
    const offset = (page - 1) * pageSize;

    const search = String(req.query.search || '').trim();
    const fromDate = String(req.query.fromDate || req.query.date || '').trim();
    const toDate = String(req.query.toDate || req.query.date || '').trim();

    const where = {};

    const validFromDate = /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : '';
    const validToDate = /^\d{4}-\d{2}-\d{2}$/.test(toDate) ? toDate : '';

    if (validFromDate || validToDate) {
      const startDate = validFromDate || validToDate;
      const endDate = validToDate || validFromDate;
      if (startDate > endDate) {
        return res.status(400).json({
          success: false,
          error: 'From date cannot be after To date'
        });
      }

      const nextDate = new Date(`${endDate}T00:00:00Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      where.createdAt = {
        [Op.gte]: `${startDate} 00:00:00`,
        [Op.lt]: `${nextDate.toISOString().split('T')[0]} 00:00:00`
      };
    }

    if (search) {
      const matchingCustomers = await customers.findAll({
        attributes: ['voucherId'],
        where: {
          [Op.or]: [
            { customerName: { [Op.like]: `%${search}%` } },
            { customerPassport: { [Op.like]: `%${search}%` } }
          ]
        },
        raw: true
      });

      const matchingVoucherIds = [
        ...new Set(matchingCustomers.map((customer) => customer.voucherId).filter(Boolean))
      ];

      where[Op.or] = [
        {
          voucherNo: {
            [Op.like]: `%${search}%`
          }
        },
        {
          id: {
            [Op.in]: matchingVoucherIds.length ? matchingVoucherIds : [0]
          }
        }
      ];
    }

    // ==============================
    // 1️⃣ COUNTS
    // ==============================
    const totalVouchers = await vouchers.count({ where });

    const activeCount = await vouchers.count({
      where: {
        ...where,
        status: 'active'
      }
    });

    const inactiveCount = await vouchers.count({
      where: {
        ...where,
        status: 'inactive'
      }
    });

    // ==============================
    // 2️⃣ FETCH PAGINATED DATA
    // ==============================
    const voucherList = await vouchers.findAll({
      attributes: ['id', 'voucherNo', 'status', 'createdAt'],
      include: [
        {
          model: customers,
          as: 'customers',
          attributes: ['id', 'customerName', 'customerGender'],
          required: false,
          separate: true,
          order: [['id', 'ASC']]
        }
      ],
      where,
      order: [
        ['status', 'ASC'],
        ['createdAt', 'DESC']
      ],
      limit: pageSize,
      offset
    });

    const formatted = voucherList.map((v) => ({
      id: v.id,
      voucherNo: v.voucherNo,
      passengerName: getPassengerName(v.customers),
      status: v.status,
      voucherDate: formatPakistanDate(v.createdAt)
    }));

    // ==============================
    // 3️⃣ RESPONSE
    // ==============================
    res.json({
      success: true,
      totalVouchers,
      activeCount,
      inactiveCount,
      page,
      pageSize,
      fromDate: validFromDate,
      toDate: validToDate,
      vouchers: formatted
    });
  } catch (err) {
    next(err);
  }
};

module.exports = listVouchersController;
