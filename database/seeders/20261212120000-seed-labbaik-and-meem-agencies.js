'use strict';

module.exports = {
  async up(queryInterface) {
    const now = new Date();
    const agencies = [
      {
        name: 'Labbaik Hajj and Umrah Travel Services Pvt. Ltd.',
        image: 'public/images/demo-labbaik-20261213.jpeg',
        address: null,
        phone: null,
        email: null
      }
    ];

    await queryInterface.bulkInsert(
      'agencies',
      agencies.map(agency => ({ ...agency, createdAt: now, updatedAt: now }))
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(
      "DELETE FROM agencies WHERE image IN ('public/images/demo-labbaik-20261213.jpeg', 'public/images/demo-meem-20261213-v2.jpeg')"
    );
  }
};
