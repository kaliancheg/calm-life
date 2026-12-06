const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const headers = ['ID', 'Дата', 'Время', 'Имя', 'Тел', 'Комментарий'];
const rows = [headers.slice()];
const sheet = {
  getLastRow() {
    return rows.length;
  },
  getRange(row, column, rowCount, columnCount) {
    return {
      getDisplayValues() {
        return [rows[0].slice(column - 1, column - 1 + columnCount)];
      },
      getValues() {
        return rows.slice(row - 1, row - 1 + rowCount).map(function (cells) {
          return cells.slice(column - 1, column - 1 + columnCount);
        });
      },
    };
  },
  appendRow(row) {
    rows.push(row);
  },
};

const context = {
  PropertiesService: {
    getScriptProperties() {
      return {
        getProperty(name) {
          return {
            MINI_MVP_SHEETS_TOKEN: 'unit-test-token',
            SPREADSHEET_ID: 'test-sheet-id',
          }[name] || '';
        },
      };
    },
  },
  SpreadsheetApp: {
    openById() {
      return {
        getSheetByName(name) {
          return name === 'Лист1' ? sheet : null;
        },
      };
    },
  },
  LockService: {
    getScriptLock() {
      return {
        tryLock() {
          return true;
        },
        releaseLock() {},
      };
    },
  },
  Utilities: {
    formatDate(date, timeZone, format) {
      return format === 'yyyy-MM-dd' ? '2026-12-06' : '10:00:00';
    },
  },
  ContentService: {
    MimeType: { JSON: 'application/json' },
    createTextOutput(text) {
      return {
        text,
        setMimeType() {
          return this;
        },
      };
    },
  },
  console,
};

const source = fs.readFileSync(
  'tourism/mini-mvp/google-apps-script/Code.gs',
  'utf8'
);
vm.runInNewContext(source, context);

function post(payload) {
  return JSON.parse(context.doPost({
    postData: { contents: JSON.stringify(payload) },
  }).text);
}

const validBooking = {
  token: 'unit-test-token',
  action: 'create_booking',
  date: '2026-12-07',
  time: '10:00',
  name: 'Анна Смирнова',
  phone: '+7 900 000-00-00',
  comment: 'Первичная консультация',
};

const created = post(validBooking);
assert.deepEqual(
  JSON.parse(JSON.stringify(created)),
  { ok: true, booking_id: 1001 }
);
assert.equal(rows.length, 2);
assert.equal(rows[1][1], '2026-12-07');
assert.equal(rows[1][4], "'+7 900 000-00-00");

const duplicate = post(validBooking);
assert.equal(duplicate.error, 'slot_taken');
assert.equal(rows.length, 2);

const weekend = post({ ...validBooking, date: '2026-12-12', time: '10:00' });
assert.equal(weekend.error, 'invalid_booking');
assert.equal(rows.length, 2);

const unauthorized = post({ ...validBooking, token: 'incorrect' });
assert.equal(unauthorized.error, 'unauthorized');

console.log('Apps Script booking tests passed');
