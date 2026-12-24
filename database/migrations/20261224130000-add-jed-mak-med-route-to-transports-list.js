'use strict';

const routes = [
  'MAK-MED-MAK-JED',
  'JED-MAK',
  'MAK-MED-MAK',
  'JED-MAK-MED-MAK-JED',
  'MAK-JED',
  'MAK-MED',
  'MED-MAK',
  'JED-MED',
  'MED-JED',
  'MED-JED-MED',
  'JED-MED-JED',
  'MED-MAK-MED',
  'MED-MAK-JED',
  'JED-MAK-MED'
];

function enumValues(values) {
  return values.map(value => `'${value}'`).join(',\n        ');
}

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE transportsLists
      MODIFY COLUMN route ENUM(
        ${enumValues(routes)}
      )
    `);
  },

  async down(queryInterface) {
    const [rows] = await queryInterface.sequelize.query(
      "SELECT COUNT(*) AS count FROM transportsLists WHERE route = 'JED-MAK-MED'"
    );
    if (Number(rows[0]?.count) > 0) {
      throw new Error('Cannot remove JED-MAK-MED while transport list rows still use it');
    }

    await queryInterface.sequelize.query(`
      ALTER TABLE transportsLists
      MODIFY COLUMN route ENUM(
        ${enumValues(routes.slice(0, -1))}
      )
    `);
  }
};
