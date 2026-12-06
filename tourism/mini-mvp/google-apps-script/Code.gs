const SHEET_NAME = 'Лист1';
const HEADERS = ['ID', 'Дата', 'Время', 'Имя', 'Тел', 'Комментарий'];
const SLOT_TIMES = ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00'];
const TIME_ZONE = 'Europe/Moscow';

function doPost(event) {
  try {
    const body = JSON.parse(event.postData.contents);
    const properties = PropertiesService.getScriptProperties();
    const expectedToken = properties.getProperty('MINI_MVP_SHEETS_TOKEN') || '';
    if (!expectedToken || typeof body.token !== 'string' || body.token !== expectedToken) {
      return jsonResponse({ ok: false, error: 'unauthorized' });
    }

    if (body.action === 'list_bookings') {
      return listBookings(body.date);
    }
    if (body.action === 'create_booking') {
      return createBooking(body);
    }
    if (body.action === 'lookup_booking') {
      return lookupBooking(body);
    }
    if (body.action === 'reschedule_booking') {
      return rescheduleBooking(body);
    }
    return jsonResponse({ ok: false, error: 'invalid_action' });
  } catch (error) {
    console.error('Mini-MVP Sheets error: ' + error.name);
    return jsonResponse({ ok: false, error: 'internal_error' });
  }
}

function listBookings(date) {
  if (!isIsoDate(date)) {
    return jsonResponse({ ok: false, error: 'invalid_date' });
  }

  const sheet = getBookingsSheet();
  const rows = getBookingRows(sheet);
  const busySlots = rows
    .filter(function (row) {
      return normalizeDate(row[1]) === date;
    })
    .map(function (row) {
      return normalizeTime(row[2]);
    })
    .filter(function (time) {
      return SLOT_TIMES.indexOf(time) !== -1;
    });

  return jsonResponse({ ok: true, busy_slots: busySlots });
}

function createBooking(body) {
  const date = body.date;
  const time = body.time;
  const name = cleanText(body.name);
  const phone = cleanText(body.phone);
  const comment = cleanText(body.comment || '');

  if (!isAllowedSlot(date, time) ||
      !name || name.length > 120 || !phone || phone.length > 30 ||
      comment.length > 1000) {
    return jsonResponse({ ok: false, error: 'invalid_booking' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return jsonResponse({ ok: false, error: 'busy' });
  }

  try {
    const sheet = getBookingsSheet();
    const rows = getBookingRows(sheet);
    const slotTaken = rows.some(function (row) {
      return normalizeDate(row[1]) === date && normalizeTime(row[2]) === time;
    });
    if (slotTaken) {
      return jsonResponse({ ok: false, error: 'slot_taken' });
    }

    const highestId = rows.reduce(function (currentHighest, row) {
      const id = Number(row[0]);
      return Number.isInteger(id) ? Math.max(currentHighest, id) : currentHighest;
    }, 1000);
    const bookingId = highestId + 1;
    sheet.appendRow([
      bookingId,
      date,
      time,
      safeCellText(name),
      safeCellText(phone),
      safeCellText(comment)
    ]);
    return jsonResponse({ ok: true, booking_id: bookingId });
  } finally {
    lock.releaseLock();
  }
}

function lookupBooking(body) {
  const bookingId = cleanBookingId(body.booking_id);
  const phone = normalizePhone(body.phone);
  if (!bookingId || !phone) {
    return jsonResponse({ ok: false, error: 'booking_not_found' });
  }

  const sheet = getBookingsSheet();
  const rows = getBookingRows(sheet);
  const rowIndex = findBookingIndex(rows, bookingId, phone);
  if (rowIndex === -1) {
    return jsonResponse({ ok: false, error: 'booking_not_found' });
  }

  const row = rows[rowIndex];
  return jsonResponse({
    ok: true,
    booking_id: cleanBookingId(row[0]),
    date: normalizeDate(row[1]),
    time: normalizeTime(row[2])
  });
}

function rescheduleBooking(body) {
  const bookingId = cleanBookingId(body.booking_id);
  const phone = normalizePhone(body.phone);
  const date = body.date;
  const time = body.time;
  if (!bookingId || !phone || !isAllowedSlot(date, time)) {
    return jsonResponse({ ok: false, error: 'invalid_booking' });
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return jsonResponse({ ok: false, error: 'busy' });
  }

  try {
    const sheet = getBookingsSheet();
    const rows = getBookingRows(sheet);
    const rowIndex = findBookingIndex(rows, bookingId, phone);
    if (rowIndex === -1) {
      return jsonResponse({ ok: false, error: 'booking_not_found' });
    }

    const slotTaken = rows.some(function (row, index) {
      return index !== rowIndex &&
        normalizeDate(row[1]) === date &&
        normalizeTime(row[2]) === time;
    });
    if (slotTaken) {
      return jsonResponse({ ok: false, error: 'slot_taken' });
    }

    sheet.getRange(rowIndex + 2, 2, 1, 2).setValues([[date, time]]);
    return jsonResponse({ ok: true, booking_id: bookingId });
  } finally {
    lock.releaseLock();
  }
}

function findBookingIndex(rows, bookingId, phone) {
  return rows.findIndex(function (row) {
    return cleanBookingId(row[0]) === bookingId &&
      normalizePhone(row[4]) === phone;
  });
}

function cleanBookingId(value) {
  const bookingId = String(value || '').trim();
  return /^\d{4,20}$/.test(bookingId) ? bookingId.replace(/^0+(?=\d)/, '') : '';
}

function normalizePhone(value) {
  let digits = String(value || '').replace(/^'/, '').replace(/\D/g, '');
  if (digits.length === 11 && digits.charAt(0) === '8') {
    digits = '7' + digits.slice(1);
  } else if (digits.length === 10) {
    digits = '7' + digits;
  }
  return digits.length >= 7 && digits.length <= 15 ? digits : '';
}

function getBookingsSheet() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!spreadsheetId) {
    throw new Error('SPREADSHEET_ID is not configured');
  }

  const sheet = SpreadsheetApp.openById(spreadsheetId).getSheetByName(SHEET_NAME);
  if (!sheet) {
    throw new Error('Booking sheet was not found');
  }

  const actualHeaders = sheet.getRange(1, 1, 1, HEADERS.length).getDisplayValues()[0];
  if (HEADERS.some(function (header, index) {
    return actualHeaders[index] !== header;
  })) {
    throw new Error('Booking sheet headers do not match');
  }
  return sheet;
}

function getBookingRows(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return [];
  }
  return sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getValues();
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parts = value.split('-').map(Number);
  const candidate = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return candidate.getUTCFullYear() === parts[0] &&
    candidate.getUTCMonth() === parts[1] - 1 &&
    candidate.getUTCDate() === parts[2];
}

function isAllowedSlot(date, time) {
  if (!isIsoDate(date) || SLOT_TIMES.indexOf(time) === -1) {
    return false;
  }
  const dateParts = date.split('-').map(Number);
  const weekday = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).getUTCDay();
  if (weekday === 0 || weekday === 6) {
    return false;
  }

  const now = new Date();
  const today = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
  if (date < today) {
    return false;
  }
  if (date === today) {
    const nowParts = Utilities.formatDate(now, TIME_ZONE, 'HH:mm:ss').split(':').map(Number);
    const nowSeconds = nowParts[0] * 3600 + nowParts[1] * 60 + nowParts[2];
    const timeParts = time.split(':').map(Number);
    const slotSeconds = timeParts[0] * 3600 + timeParts[1] * 60;
    if (slotSeconds < nowSeconds + 4 * 60 * 60) {
      return false;
    }
  }
  return true;
}

function normalizeDate(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, TIME_ZONE, 'yyyy-MM-dd');
  }
  return String(value || '').trim();
}

function normalizeTime(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, TIME_ZONE, 'HH:mm');
  }
  if (typeof value === 'number' && value >= 0 && value < 1) {
    const totalMinutes = Math.round(value * 24 * 60);
    return pad(Math.floor(totalMinutes / 60) % 24) + ':' + pad(totalMinutes % 60);
  }
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  return match ? pad(Number(match[1])) + ':' + match[2] : '';
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function safeCellText(value) {
  return /^[=+\-@]/.test(value) ? "'" + value : value;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function jsonResponse(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
