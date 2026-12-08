'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(
      "ALTER TABLE `hotelsLists` MODIFY COLUMN `city` ENUM('MAKKAH','MADINAH','RIYADH','JEDDAH','DAMMAM') NULL"
    );

    const [existing] = await queryInterface.sequelize.query(
      "SELECT `id` FROM `hotelsLists` WHERE `city` = 'DAMMAM' AND `name` IS NULL LIMIT 1"
    );

    if (!existing.length) {
      await queryInterface.bulkInsert('hotelsLists', [{
        name: null,
        city: 'DAMMAM',
        createdAt: new Date(),
        updatedAt: new Date()
      }], {});
    }
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.bulkDelete('hotelsLists', {
      city: 'DAMMAM',
      name: null
    }, {});

    await queryInterface.sequelize.query(
      "ALTER TABLE `hotelsLists` MODIFY COLUMN `city` ENUM('MAKKAH','MADINAH','RIYADH','JEDDAH') NULL"
    );
  }
};
