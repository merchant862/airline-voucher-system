'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(
      "ALTER TABLE `hotelsLists` MODIFY COLUMN `city` ENUM('MAKKAH','MADINAH','RIYADH','JEDDAH','DAMMAM') NULL"
    );

    const names = [
      'Area, Makkah Al Mukarramah Rd, Al Hada',
      'Area, Business Gate, Qurtubah',
      '6781 Abdullah Alsahmi St, Al Safarat',
      'King Fahd Branch Rd, Al Olaya',
      '4248 Prince Mohammed bin Salman bin Abdulaziz Road, Ar Rab',
      'Prince Turki Bin Abdulaziz Road The Boulevard',
      'Olaya St, Al Olaya',
      'Olaya St, Al Olaya',
      'Opposite of Ministry of Interior, King Fahd Rd, An Namudhajiyah',
      'King Saud Rd, Al Mutamarat',
      'King Fahd Rd, Sahafah District',
      'Wadi Al Muaydin, Street, Unit 4, Imam Saud Ibn Abdul Aziz Road',
      '2385 Olaya St, Al Olaya 12611',
      '7826 Umro Adhamry Street, Al Safarat',
      'Granada Area, North Ring Road, exit 08, Granada Area',
      'District, 3478 North Ring Road Exit 4 Al Ghadeer',
      'District, 8333 King Saud Road Al Wizarat',
      'District, 7713 King Fahad Road Al Sahafah',
      'Unit 3369, 3606 Northern Ring Rd, Al Ghadir',
      'Al Urubah Rd, King Abdullah Dt.',
      '8662 Turki Ibn Abdullah Al Saud, As Sulimaniyah',
      'MMRP+RG, 7325 Al Ulaya, 2264',
      'District, 2941 Makkah Al Mukarramah Road, Al Hada',
      'Ash Sharaq, Prince Turki Ibn Abdulaziz Al Awwal Road',
      '8015 Al Urubah Rd, Al Mathar Ash Shamali, 2519',
      'King Saud Rd, 2722, King Faisal Road',
      'Exit 9, Al Imam Saud Ibn Abdul Aziz Branch Rd, Al Mughrizat',
      'MMRP+Q7W, Olaya St, Al Olaya',
      '6623 Eastern Ring Rd, Gharnitah',
      'Olaya St, Al Olaya',
      'King Abdullah Branch Rd, Al Wurud, Riyadh 12216',
      'Prince Abdulrahman Bin Abdulaziz, Ministries Area',
      'Al Mubarakiah Plaza, King Abdulaziz Street, Ad Dhubbat',
      '3092 Al Imam Saud Ibn Abdul Aziz Branch Rd, Al Izdihar',
      '2653 Northern Ring Rd, Al Muruj',
      'Olaya St, Al Olaya',
      '7590 Wadi Al Artawi St, Al Olaya',
      'Holiday Inn, Intersection Olaya Street and Khurais Road, Next to',
      'Eastern Ring Branch Rd, Al Jazirah',
      'Al Thumama Road, Qurtubah',
      'Olaya St, Al Wurud'
    ];

    const uniqueNames = [...new Set(names)];
    const existing = await queryInterface.sequelize.query(
      "SELECT `name` FROM `hotelsLists` WHERE `city` = 'RIYADH'",
      { type: Sequelize.QueryTypes.SELECT }
    );
    const existingNames = new Set(existing.map(row => row.name));
    const now = new Date();
    const rows = uniqueNames
      .filter(name => !existingNames.has(name))
      .map(name => ({ name, city: 'RIYADH', createdAt: now, updatedAt: now }));

    if (rows.length) {
      await queryInterface.bulkInsert('hotelsLists', rows, {});
    }
  },

  async down(queryInterface, Sequelize) {
    const names = [
      'Area, Makkah Al Mukarramah Rd, Al Hada',
      'Area, Business Gate, Qurtubah',
      '6781 Abdullah Alsahmi St, Al Safarat',
      'King Fahd Branch Rd, Al Olaya',
      '4248 Prince Mohammed bin Salman bin Abdulaziz Road, Ar Rab',
      'Prince Turki Bin Abdulaziz Road The Boulevard',
      'Olaya St, Al Olaya',
      'Opposite of Ministry of Interior, King Fahd Rd, An Namudhajiyah',
      'King Saud Rd, Al Mutamarat',
      'King Fahd Rd, Sahafah District',
      'Wadi Al Muaydin, Street, Unit 4, Imam Saud Ibn Abdul Aziz Road',
      '2385 Olaya St, Al Olaya 12611',
      '7826 Umro Adhamry Street, Al Safarat',
      'Granada Area, North Ring Road, exit 08, Granada Area',
      'District, 3478 North Ring Road Exit 4 Al Ghadeer',
      'District, 8333 King Saud Road Al Wizarat',
      'District, 7713 King Fahad Road Al Sahafah',
      'Unit 3369, 3606 Northern Ring Rd, Al Ghadir',
      'Al Urubah Rd, King Abdullah Dt.',
      '8662 Turki Ibn Abdullah Al Saud, As Sulimaniyah',
      'MMRP+RG, 7325 Al Ulaya, 2264',
      'District, 2941 Makkah Al Mukarramah Road, Al Hada',
      'Ash Sharaq, Prince Turki Ibn Abdulaziz Al Awwal Road',
      '8015 Al Urubah Rd, Al Mathar Ash Shamali, 2519',
      'King Saud Rd, 2722, King Faisal Road',
      'Exit 9, Al Imam Saud Ibn Abdul Aziz Branch Rd, Al Mughrizat',
      'MMRP+Q7W, Olaya St, Al Olaya',
      '6623 Eastern Ring Rd, Gharnitah',
      'King Abdullah Branch Rd, Al Wurud, Riyadh 12216',
      'Prince Abdulrahman Bin Abdulaziz, Ministries Area',
      'Al Mubarakiah Plaza, King Abdulaziz Street, Ad Dhubbat',
      '3092 Al Imam Saud Ibn Abdul Aziz Branch Rd, Al Izdihar',
      '2653 Northern Ring Rd, Al Muruj',
      '7590 Wadi Al Artawi St, Al Olaya',
      'Holiday Inn, Intersection Olaya Street and Khurais Road, Next to',
      'Eastern Ring Branch Rd, Al Jazirah',
      'Al Thumama Road, Qurtubah',
      'Olaya St, Al Wurud'
    ];

    await queryInterface.bulkDelete('hotelsLists', {
      city: 'RIYADH',
      name: { [Sequelize.Op.in]: names }
    }, {});
  }
};
