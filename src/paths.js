'use strict';
const path = require('path');
const DATA = process.env.SC_DATA_DIR || path.join(__dirname, '..', 'data');   // tests point this at a temp folder
module.exports = { DATA, LOGS: path.join(DATA, 'logs') };
