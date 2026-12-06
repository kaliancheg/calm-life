(function () {
  'use strict';

  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendButton = document.getElementById('send-btn');
  const messagesElement = document.getElementById('chat-messages');
  const conversation = [];
  const maxHistory = 12;
  let bookingState = null;
  let rescheduleState = null;
  let lastBooking = null;


  function addMessage(text, role) {
    const message = document.createElement('div');
    message.className = 'ay-message ay-message-' + role;
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    message.appendChild(paragraph);
    messagesElement.appendChild(message);
    messagesElement.scrollTop = messagesElement.scrollHeight;
    return message;
  }

  function addTypingIndicator() {
    const indicator = document.createElement('div');
    indicator.className = 'ay-message ay-message-assistant ay-typing';
    indicator.setAttribute('aria-label', 'AI-помощник печатает');
    indicator.innerHTML = '<i></i><i></i><i></i>';
    messagesElement.appendChild(indicator);
    messagesElement.scrollTop = messagesElement.scrollHeight;
    return indicator;
  }

  function isBookingIntent(text) {
    return /запис|(?:хочу|можно|нужно).{0,24}(?:при[её]м|консультац)|(?:^|\s)на\s+при[её]м/i.test(text);
  }

  function isRescheduleIntent(text) {
    return /(?:перенести|перенос|изменить|поменять|сменить).{0,40}(?:запис|при[её]м|дат|врем|на\s+\d)|(?:запис|при[её]м|дат|врем).{0,40}(?:перенести|перенос|изменить|поменять|сменить)/i.test(text);
  }

  function isCancelBookingRequest(text) {
    return /(?:отменить|отмена|аннулировать).{0,30}(?:запис|при[её]м)|(?:запис|при[её]м).{0,30}(?:отменить|отмена|аннулировать)/i.test(text);
  }

  function isCancellation(text) {
    return /^(?:отмена|отменить|отмените|не надо|не нужно|стоп|cancel|передумал(?:а)?)$/i.test(text.trim());
  }

  function extractBookingId(text, allowBare) {
    let match = text.match(/(?:№|номер(?: записи)?|id\s*[:#]?)\s*(\d{4,20})/i);
    if (!match && allowBare) match = text.match(/^\s*(\d{4,20})\s*$/);
    return match ? match[1] : '';
  }

  function extractName(text) {
    const match = text.match(/(?:меня зовут|мо[её] имя|имя\s*[:\-])\s*([^,.!?]+)/i);
    return match ? match[1].trim() : '';
  }

  function extractPhone(text, allowShort) {
    const candidates = text.match(/\+?\s*\d(?:[\d\s().-]*\d)?/g) || [];
    for (const candidate of candidates) {
      const digits = candidate.replace(/\D/g, '');
      const minimumDigits = allowShort ? 7 : 10;
      if (digits.length >= minimumDigits && digits.length <= 15) {
        return candidate.trim();
      }
    }
    return '';
  }

  function parseTime(text) {
    let match = text.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
    if (match) return String(Number(match[1])).padStart(2, '0') + ':' + match[2];

    match = text.match(/(?:^|\s)(?:в|на)\s*([01]?\d|2[0-3])\s*(?:ч(?:ас(?:а|ов)?)?)?(?=$|\s|[,.;!?])/i);
    if (!match) {
      match = text.match(/^\s*([01]?\d|2[0-3])\s*(?:ч(?:ас(?:а|ов)?)?)?\s*$/i);
    }
    return match ? String(Number(match[1])).padStart(2, '0') + ':00' : '';
  }

  function parseRescheduleTime(text) {
    const candidates = [];
    const colonTimePattern = /(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g;
    const spokenTimePattern = /(?:^|\s)(?:в|на)\s*([01]?\d|2[0-3])\s*(?:ч(?:ас(?:а|ов)?)?)?(?=$|\s|[,.;!?])/gi;
    let match;

    while ((match = colonTimePattern.exec(text)) !== null) {
      candidates.push({
        index: match.index,
        time: String(Number(match[1])).padStart(2, '0') + ':' + match[2],
      });
    }
    while ((match = spokenTimePattern.exec(text)) !== null) {
      candidates.push({
        index: match.index,
        time: String(Number(match[1])).padStart(2, '0') + ':00',
      });
    }

    if (!candidates.length) return parseTime(text);
    candidates.sort(function (left, right) {
      return left.index - right.index;
    });
    return candidates[candidates.length - 1].time;
  }

  function isSkippedComment(text) {
    return /^(нет|нечего добавить|пропустить|без комментария|без комментариев|не хочу)$/i.test(text.trim());
  }

  function formatDate(date) {
    const parts = date.split('-');
    return parts[2] + '.' + parts[1] + '.' + parts[0];
  }

  function availableTimesText(slots) {
    return slots.join(', ');
  }

  function askForNextDetails() {
    if (!bookingState.name) {
      bookingState.step = 'name';
      addMessage('Как к вам обращаться? Напишите имя.', 'assistant');
      return;
    }
    if (!bookingState.phone) {
      bookingState.step = 'phone';
      addMessage('Оставьте, пожалуйста, номер телефона для связи.', 'assistant');
      return;
    }

    bookingState.step = 'comment';
    addMessage(
      'Кратко опишите тему консультации или напишите «пропустить». Не указывайте лишние личные или медицинские сведения.',
      'assistant'
    );
  }

  async function loadSlotsForText(text) {
    const response = await fetch('/api/mini-mvp/booking/slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date_text: text }),
    });
    const data = await response.json();
    if (response.status === 400) return { invalid: true, error: data.error };
    if (!response.ok || !Array.isArray(data.slots) || typeof data.date !== 'string') {
      throw new Error(data.error || 'Не удалось проверить расписание. Попробуйте позже.');
    }
    return data;
  }

  async function loadSlotsForDate(date) {
    const response = await fetch('/api/mini-mvp/booking/slots?date=' + encodeURIComponent(date));
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.slots)) {
      throw new Error(data.error || 'Не удалось обновить свободное время.');
    }
    return data;
  }

  function showBookingSummary() {
    bookingState.step = 'confirmation';
    const comment = bookingState.comment || 'не указан';
    addMessage(
      'Проверьте запись: ' + formatDate(bookingState.date) + ' в ' + bookingState.time +
        ', имя: ' + bookingState.name + ', телефон: ' + bookingState.phone +
        ', комментарий: ' + comment + '. Для подтверждения передачи этих данных и записи ответьте «Подтверждаю». Чтобы отказаться, напишите «Отмена».',
      'assistant'
    );
  }

  async function saveBooking() {
    const response = await fetch('/api/mini-mvp/booking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        date: bookingState.date,
        time: bookingState.time,
        name: bookingState.name,
        phone: bookingState.phone,
        comment: bookingState.comment,
        consent: true,
      }),
    });
    const data = await response.json();

    if (response.status === 409) {
      const refreshed = await loadSlotsForDate(bookingState.date);
      bookingState.slots = refreshed.slots;
      bookingState.time = '';
      bookingState.step = 'time';
      addMessage(
        'Это время только что заняли. Доступны: ' +
          (bookingState.slots.length ? availableTimesText(bookingState.slots) : 'свободных слотов больше нет') +
          '. Выберите другое время или напишите другую дату.',
        'assistant'
      );
      if (!bookingState.slots.length) bookingState.step = 'date';
      return;
    }
    if (!response.ok || data.ok !== true) {
      if (response.status === 400 && /время недоступно/i.test(data.error || '')) {
        const refreshed = await loadSlotsForDate(bookingState.date);
        bookingState.slots = refreshed.slots;
        bookingState.time = '';
        bookingState.step = bookingState.slots.length ? 'time' : 'date';
        addMessage(
          'Выбранное время больше недоступно. ' +
            (bookingState.slots.length
              ? 'Свободны: ' + availableTimesText(bookingState.slots) + '. Напишите удобное время.'
              : 'На эту дату свободных слотов нет. Напишите другую дату.'),
          'assistant'
        );
        return;
      }
      if (response.status === 400 && /телефон/i.test(data.error || '')) {
        bookingState.step = 'phone';
        addMessage('Не получилось распознать номер. Напишите телефон, например +7 900 000-00-00.', 'assistant');
        return;
      }
      throw new Error(data.error || 'Не удалось подтвердить запись. Попробуйте ещё раз.');
    }

    lastBooking = {
      booking_id: String(data.booking_id),
      date: data.date,
      time: data.time,
      phone: bookingState.phone,
    };
    addMessage(
      'Запись №' + data.booking_id + ' подтверждена на ' + formatDate(data.date) + ' в ' + data.time +
        '. Специалист свяжется с вами по организационным деталям.',
      'assistant'
    );
    bookingState = null;
  }

  async function lookupBooking() {
    const response = await fetch('/api/mini-mvp/booking/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: rescheduleState.bookingId,
        phone: rescheduleState.phone,
      }),
    });
    const data = await response.json();
    if (!response.ok || data.ok !== true) {
      if (response.status === 404) {
        rescheduleState = null;
        addMessage('Не удалось найти запись с таким номером и телефоном. Проверьте данные и начните перенос заново.', 'assistant');
        return;
      }
      throw new Error(data.error || 'Не удалось проверить запись. Попробуйте позже.');
    }

    rescheduleState.originalDate = data.date;
    rescheduleState.originalTime = data.time;
    const pendingText = rescheduleState.pendingText;
    rescheduleState.pendingText = '';
    addMessage(
      'Нашёл запись №' + data.booking_id + ': ' + formatDate(data.date) + ' в ' + data.time + '.',
      'assistant'
    );
    if (pendingText) {
      await handleRescheduleTarget(pendingText);
    } else {
      rescheduleState.step = 'target';
      addMessage('Напишите новую дату и/или время, например «завтра в 16:00».', 'assistant');
    }
  }

  async function startRescheduling(text) {
    const mentionedId = extractBookingId(text, false);
    if (lastBooking && (!mentionedId || mentionedId === lastBooking.booking_id)) {
      rescheduleState = {
        step: 'target',
        bookingId: lastBooking.booking_id,
        phone: lastBooking.phone,
        originalDate: lastBooking.date,
        originalTime: lastBooking.time,
        targetDate: '',
        slots: [],
        time: '',
      };
      addMessage(
        'В этом чате последняя запись №' + lastBooking.booking_id + ' назначена на ' +
          formatDate(lastBooking.date) + ' в ' + lastBooking.time + '. Если хотите перенести другую запись, укажите её номер.',
        'assistant'
      );
      await handleRescheduleTarget(text);
      return;
    }

    rescheduleState = {
      step: mentionedId ? 'phone' : 'booking_id',
      bookingId: mentionedId,
      phone: '',
      originalDate: '',
      originalTime: '',
      targetDate: '',
      slots: [],
      time: '',
      pendingText: text,
    };
    addMessage(
      mentionedId
        ? 'Напишите телефон, который указывали при записи, чтобы я нашёл запись №' + mentionedId + '.'
        : 'Чтобы найти запись, напишите её номер из подтверждения. Если открыли новый чат, дополнительно попрошу телефон, указанный при записи.',
      'assistant'
    );
  }

  async function handleRescheduleTarget(text) {
    let result = await loadSlotsForText(text);
    if (result.invalid) {
      result = await loadSlotsForDate(rescheduleState.targetDate || rescheduleState.originalDate);
    }
    if (result.date === rescheduleState.originalDate &&
        result.slots.indexOf(rescheduleState.originalTime) === -1) {
      result.slots.push(rescheduleState.originalTime);
      result.slots.sort();
    }

    rescheduleState.targetDate = result.date;
    rescheduleState.slots = result.slots;
    if (!result.slots.length) {
      rescheduleState.step = 'target';
      addMessage('На ' + formatDate(result.date) + ' нет свободных слотов. Напишите другую дату.', 'assistant');
      return;
    }

    const requestedTime = parseRescheduleTime(text);
    if (requestedTime && result.slots.indexOf(requestedTime) !== -1) {
      if (result.date === rescheduleState.originalDate && requestedTime === rescheduleState.originalTime) {
        rescheduleState.step = 'target';
        addMessage('Запись уже назначена на эту дату и время. Напишите новый вариант, если хотите изменить запись.', 'assistant');
        return;
      }
      rescheduleState.time = requestedTime;
      showRescheduleSummary();
      return;
    }

    rescheduleState.step = 'target_time';
    addMessage(
      'На ' + formatDate(result.date) + ' свободны: ' + availableTimesText(result.slots) +
        '. Напишите удобное время. Чтобы сменить дату, укажите её текстом.',
      'assistant'
    );
  }

  function showRescheduleSummary() {
    rescheduleState.step = 'confirmation';
    addMessage(
      'Перенести запись №' + rescheduleState.bookingId + ' с ' +
        formatDate(rescheduleState.originalDate) + ' в ' + rescheduleState.originalTime +
        ' на ' + formatDate(rescheduleState.targetDate) + ' в ' + rescheduleState.time +
        '? Чтобы подтвердить изменение, ответьте «Подтверждаю». Исходная запись останется без изменений, если вы откажетесь.',
      'assistant'
    );
  }

  async function saveRescheduledBooking() {
    const response = await fetch('/api/mini-mvp/booking/reschedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: rescheduleState.bookingId,
        phone: rescheduleState.phone,
        date: rescheduleState.targetDate,
        time: rescheduleState.time,
        consent: true,
      }),
    });
    const data = await response.json();

    if (response.status === 409 ||
        (response.status === 400 && /время недоступно/i.test(data.error || ''))) {
      const refreshed = await loadSlotsForDate(rescheduleState.targetDate);
      rescheduleState.slots = refreshed.slots;
      if (rescheduleState.targetDate === rescheduleState.originalDate &&
          rescheduleState.slots.indexOf(rescheduleState.originalTime) === -1) {
        rescheduleState.slots.push(rescheduleState.originalTime);
        rescheduleState.slots.sort();
      }
      rescheduleState.time = '';
      rescheduleState.step = rescheduleState.slots.length ? 'target_time' : 'target';
      addMessage(
        'Это время только что заняли. ' +
          (rescheduleState.slots.length
            ? 'На ' + formatDate(rescheduleState.targetDate) + ' доступны: ' + availableTimesText(rescheduleState.slots) + '. Выберите другое время.'
            : 'На эту дату больше нет свободных слотов. Напишите другую дату.') +
          ' Исходная запись не изменена.',
        'assistant'
      );
      return;
    }
    if (response.status === 404) {
      rescheduleState = null;
      addMessage('Не удалось найти запись с таким номером и телефоном. Перенос не выполнен.', 'assistant');
      return;
    }
    if (!response.ok || data.ok !== true) {
      throw new Error(data.error || 'Не удалось перенести запись. Попробуйте ещё раз.');
    }

    if (lastBooking && lastBooking.booking_id === rescheduleState.bookingId) {
      lastBooking.date = data.date;
      lastBooking.time = data.time;
    }
    addMessage(
      'Запись №' + data.booking_id + ' перенесена на ' + formatDate(data.date) + ' в ' + data.time + '.',
      'assistant'
    );
    rescheduleState = null;
  }

  async function handleRescheduleTurn(text) {
    if (isCancellation(text)) {
      rescheduleState = null;
      addMessage('Хорошо, перенос отменён. Исходная запись не изменена.', 'assistant');
      return;
    }

    if (rescheduleState.step === 'booking_id') {
      const bookingId = extractBookingId(text, true);
      if (!bookingId) {
        addMessage('Напишите номер записи из сообщения с подтверждением.', 'assistant');
        return;
      }
      rescheduleState.bookingId = bookingId;
      rescheduleState.step = 'phone';
      addMessage('Теперь напишите телефон, который указывали при записи.', 'assistant');
      return;
    }

    if (rescheduleState.step === 'phone') {
      const phone = extractPhone(text, true);
      if (!phone) {
        addMessage('Не получилось распознать телефон. Напишите номер, например +7 900 000-00-00.', 'assistant');
        return;
      }
      rescheduleState.phone = phone;
      await lookupBooking();
      return;
    }

    if (rescheduleState.step === 'target' || rescheduleState.step === 'target_time') {
      await handleRescheduleTarget(text);
      return;
    }

    if (rescheduleState.step === 'confirmation') {
      if (/^(нет|не подтверждаю|изменить|исправить)$/i.test(text.trim())) {
        rescheduleState = null;
        addMessage('Хорошо, перенос не выполнен. Исходная запись сохранена.', 'assistant');
        return;
      }
      if (!/^(да|подтверждаю|подтвердить|согласен|согласна|верно|ок(?:ей)?|хорошо)(?:[\s,.!]|$)/i.test(text.trim())) {
        addMessage('Чтобы перенести запись, ответьте «Подтверждаю» или напишите «Отмена».', 'assistant');
        return;
      }
      await saveRescheduledBooking();
    }
  }

  async function handleBookingTurn(text) {
    if (isCancellation(text)) {
      bookingState = null;
      addMessage('Хорошо, оформление записи отменено. Вы можете продолжить задавать вопросы.', 'assistant');
      return;
    }

    if (bookingState.step === 'date') {
      const result = await loadSlotsForText(text);
      if (result.invalid) {
        addMessage(
          'На какую дату хотите прийти? Напишите, например, 15.12.2026, «завтра» или «в следующий понедельник».',
          'assistant'
        );
        return;
      }
      bookingState.date = result.date;
      bookingState.slots = result.slots;
      if (!result.slots.length) {
        addMessage(
          'На ' + formatDate(result.date) + ' нет доступных слотов. Напишите другую дату.',
          'assistant'
        );
        return;
      }

      const requestedTime = parseTime(text);
      if (requestedTime && bookingState.slots.indexOf(requestedTime) !== -1) {
        bookingState.time = requestedTime;
        askForNextDetails();
        return;
      }
      bookingState.step = 'time';
      addMessage(
        'На ' + formatDate(result.date) + ' свободны: ' + availableTimesText(result.slots) +
          '. Какое время вам подходит? Напишите, например, «10:00».',
        'assistant'
      );
      return;
    }

    if (bookingState.step === 'time') {
      const requestedTime = parseTime(text);
      if (!requestedTime || bookingState.slots.indexOf(requestedTime) === -1) {
        const newDate = await loadSlotsForText(text);
        if (!newDate.invalid) {
          bookingState.date = newDate.date;
          bookingState.slots = newDate.slots;
          bookingState.time = '';
          if (!newDate.slots.length) {
            bookingState.step = 'date';
            addMessage(
              'На ' + formatDate(newDate.date) + ' нет доступных слотов. Напишите другую дату.',
              'assistant'
            );
            return;
          }
          addMessage(
            'На ' + formatDate(newDate.date) + ' свободны: ' + availableTimesText(newDate.slots) +
              '. Какое время вам подходит?',
            'assistant'
          );
          return;
        }
        addMessage(
          'Пожалуйста, выберите время из доступных: ' + availableTimesText(bookingState.slots) +
            '. Можно также указать другую дату.',
          'assistant'
        );
        return;
      }
      bookingState.time = requestedTime;
      askForNextDetails();
      return;
    }

    if (bookingState.step === 'name') {
      const name = extractName(text) || text.trim();
      if (name.length < 2 || name.length > 120 || /\d/.test(name)) {
        addMessage('Напишите, пожалуйста, имя без номера телефона.', 'assistant');
        return;
      }
      bookingState.name = name;
      askForNextDetails();
      return;
    }

    if (bookingState.step === 'phone') {
      const phone = extractPhone(text, true);
      if (!phone) {
        addMessage('Не получилось распознать номер. Напишите телефон, например +7 900 000-00-00.', 'assistant');
        return;
      }
      bookingState.phone = phone;
      askForNextDetails();
      return;
    }

    if (bookingState.step === 'comment') {
      if (!isSkippedComment(text) && text.length > 1000) {
        addMessage('Комментарий слишком длинный. Сократите его до 1000 символов или напишите «пропустить».', 'assistant');
        return;
      }
      bookingState.comment = isSkippedComment(text) ? '' : text.trim();
      showBookingSummary();
      return;
    }

    if (bookingState.step === 'confirmation') {
      if (/^(нет|не подтверждаю|изменить|исправить)$/i.test(text.trim())) {
        bookingState = null;
        addMessage('Хорошо, запись не оформлена. Если захотите начать заново, напишите, что хотите записаться.', 'assistant');
        return;
      }
      if (!/^(да|подтверждаю|подтвердить|согласен|согласна|верно|ок(?:ей)?|хорошо)(?:[\s,.!]|$)/i.test(text.trim())) {
        addMessage('Чтобы завершить запись, ответьте «Подтверждаю» или напишите «Отмена».', 'assistant');
        return;
      }
      await saveBooking();
    }
  }

  async function sendToAssistant(content) {
    const pendingConversation = conversation.concat({ role: 'user', content: content });
    const typing = addTypingIndicator();

    try {
      const response = await fetch('/api/mini-mvp/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: pendingConversation.slice(-maxHistory) }),
      });
      const data = await response.json();

      if (!response.ok || typeof data.reply !== 'string' || !data.reply.trim()) {
        throw new Error(data.error || 'Не удалось получить ответ. Попробуйте ещё раз.');
      }

      conversation.splice(0, conversation.length, ...pendingConversation.slice(-maxHistory));
      conversation.push({ role: 'assistant', content: data.reply.trim() });
      if (conversation.length > maxHistory) conversation.splice(0, conversation.length - maxHistory);
      typing.remove();
      addMessage(data.reply.trim(), 'assistant');
    } catch (error) {
      typing.remove();
      throw error;
    }
  }

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const content = input.value.trim();
    if (!content || sendButton.disabled) return;

    addMessage(content, 'user');
    input.value = '';
    input.disabled = true;
    sendButton.disabled = true;
    sendButton.querySelector('span:first-child').textContent =
      bookingState || rescheduleState || isBookingIntent(content) || isRescheduleIntent(content)
      ? 'Уточняю…'
      : 'Отвечаю…';

    try {
      if (rescheduleState) {
        await handleRescheduleTurn(content);
      } else if (bookingState) {
        await handleBookingTurn(content);
      } else if (isRescheduleIntent(content)) {
        await startRescheduling(content);
      } else if (isCancelBookingRequest(content)) {
        addMessage('Отмена записи через чат пока не поддерживается. Перенос записи можно начать фразой «хочу перенести запись».', 'assistant');
      } else if (isBookingIntent(content)) {
        bookingState = {
          step: 'date',
          date: '',
          slots: [],
          time: '',
          name: extractName(content),
          phone: extractPhone(content, false),
          comment: '',
        };
        await handleBookingTurn(content);
      } else {
        await sendToAssistant(content);
      }
    } catch (error) {
      addMessage(error.message || 'Не удалось связаться с помощником. Попробуйте ещё раз.', 'error');
    } finally {
      input.disabled = false;
      sendButton.disabled = false;
      sendButton.querySelector('span:first-child').textContent = 'Отправить';
      input.focus();
    }
  });

  input.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
})();
