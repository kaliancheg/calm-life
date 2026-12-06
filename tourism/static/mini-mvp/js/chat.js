(function () {
  'use strict';

  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendButton = document.getElementById('send-btn');
  const messagesElement = document.getElementById('chat-messages');
  const conversation = [];
  const maxHistory = 12;
  let bookingState = null;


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

  function isCancellation(text) {
    return /^(?:отмена|отменить|отмените|не надо|не нужно|стоп|cancel|передумал(?:а)?)$/i.test(text.trim());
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

    match = text.match(/(?:^|\s)в\s*([01]?\d|2[0-3])\s*(?:ч(?:ас(?:а|ов)?)?)?(?=$|\s|[,.;!?])/i);
    if (!match) {
      match = text.match(/^\s*([01]?\d|2[0-3])\s*(?:ч(?:ас(?:а|ов)?)?)?\s*$/i);
    }
    return match ? String(Number(match[1])).padStart(2, '0') + ':00' : '';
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

    addMessage(
      'Запись №' + data.booking_id + ' подтверждена на ' + formatDate(data.date) + ' в ' + data.time +
        '. Специалист свяжется с вами по организационным деталям.',
      'assistant'
    );
    bookingState = null;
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
    sendButton.querySelector('span:first-child').textContent = bookingState || isBookingIntent(content)
      ? 'Уточняю…'
      : 'Отвечаю…';

    try {
      if (bookingState) {
        await handleBookingTurn(content);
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
