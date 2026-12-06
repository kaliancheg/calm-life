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
      setValues(values) {
        values.forEach(function (value, rowOffset) {
          const target = rows[row - 1 + rowOffset];
          value.forEach(function (cell, columnOffset) {
            target[column - 1 + columnOffset] = cell;
          });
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

const lookup = post({
  token: 'unit-test-token',
  action: 'lookup_booking',
  booking_id: '1001',
  phone: '8 (900) 000-00-00',
});
assert.equal(lookup.ok, true);
assert.equal(lookup.booking_id, '1001');
assert.equal(lookup.date, '2026-12-07');
assert.equal(lookup.time, '10:00');

const notFound = post({
  token: 'unit-test-token',
  action: 'lookup_booking',
  booking_id: '1001',
  phone: '+7 900 000-00-01',
});
assert.equal(notFound.error, 'booking_not_found');

const moved = post({
  token: 'unit-test-token',
  action: 'reschedule_booking',
  booking_id: '1001',
  phone: '+7 900 000-00-00',
  date: '2026-12-08',
  time: '16:00',
});
assert.equal(moved.ok, true);
assert.equal(rows[1][0], 1001);
assert.equal(rows[1][1], '2026-12-08');
assert.equal(rows[1][2], '16:00');
assert.equal(rows[1][3], 'Анна Смирнова');
assert.equal(rows[1][4], "'+7 900 000-00-00");
assert.equal(rows[1][5], 'Первичная консультация');

rows.push([1002, '2026-12-09', '10:00', 'Борис Петров', "'+7 900 111-11-11", '']);
const conflictingMove = post({
  token: 'unit-test-token',
  action: 'reschedule_booking',
  booking_id: '1001',
  phone: '+7 900 000-00-00',
  date: '2026-12-09',
  time: '10:00',
});
assert.equal(conflictingMove.error, 'slot_taken');
assert.equal(rows[1][1], '2026-12-08');
assert.equal(rows[1][2], '16:00');

console.log('Apps Script booking tests passed');
