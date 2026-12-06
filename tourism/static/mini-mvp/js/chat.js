(function () {
  'use strict';

  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendButton = document.getElementById('send-btn');
  const messagesElement = document.getElementById('chat-messages');
  const bookingOpenButton = document.getElementById('booking-open');
  const bookingPanel = document.getElementById('booking-panel');
  const bookingForm = document.getElementById('booking-form');
  const bookingDate = document.getElementById('booking-date');
  const bookingTime = document.getElementById('booking-time');
  const bookingSubmit = document.getElementById('booking-submit');
  const bookingStatus = document.getElementById('booking-status');
  const conversation = [];
  const maxHistory = 12;

  function setBookingStatus(text, isError) {
    bookingStatus.textContent = text;
    bookingStatus.classList.toggle('is-error', Boolean(isError));
  }

  function updateBookingSubmitState() {
    bookingSubmit.disabled = bookingTime.disabled || !bookingTime.value || !bookingForm.checkValidity();
  }

  async function loadBookingSlots(selectedDate) {
    bookingTime.disabled = true;
    bookingTime.innerHTML = '<option value="">Загружаем свободное время…</option>';
    bookingSubmit.disabled = true;
    setBookingStatus('', false);

    const url = new URL('/api/mini-mvp/booking/slots', window.location.origin);
    if (selectedDate) url.searchParams.set('date', selectedDate);

    try {
      const response = await fetch(url.toString());
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.slots) || typeof data.date !== 'string' ||
          typeof data.today !== 'string') {
        throw new Error(data.error || 'Не удалось загрузить доступное время.');
      }

      bookingDate.min = data.today;
      if (!selectedDate) bookingDate.value = data.date;
      bookingTime.innerHTML = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = data.slots.length ? 'Выберите время' : 'Нет свободного времени';
      bookingTime.appendChild(placeholder);
      data.slots.forEach(function (slot) {
        const option = document.createElement('option');
        option.value = slot;
        option.textContent = slot;
        bookingTime.appendChild(option);
      });
      bookingTime.disabled = data.slots.length === 0;
      if (!data.slots.length) {
        setBookingStatus('На эту дату нет свободных интервалов. Выберите другой будний день.', false);
      }
      updateBookingSubmitState();
    } catch (error) {
      bookingTime.innerHTML = '<option value="">Свободное время недоступно</option>';
      setBookingStatus(error.message || 'Не удалось загрузить время. Попробуйте позже.', true);
    }
  }

  bookingOpenButton.addEventListener('click', function () {
    bookingPanel.hidden = !bookingPanel.hidden;
    if (!bookingPanel.hidden) {
      loadBookingSlots(bookingDate.value || '');
    }
    if (!bookingPanel.hidden) bookingDate.focus();
  });

  bookingDate.addEventListener('change', function () {
    if (bookingDate.value) loadBookingSlots(bookingDate.value);
  });

  bookingForm.addEventListener('input', updateBookingSubmitState);
  bookingForm.addEventListener('change', updateBookingSubmitState);

  bookingForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    if (bookingSubmit.disabled) return;

    bookingSubmit.disabled = true;
    bookingSubmit.textContent = 'Сохраняем…';
    setBookingStatus('', false);
    const payload = {
      date: bookingDate.value,
      time: bookingTime.value,
      name: document.getElementById('booking-name').value.trim(),
      phone: document.getElementById('booking-phone').value.trim(),
      comment: document.getElementById('booking-comment').value.trim(),
      consent: document.getElementById('booking-consent').checked,
    };

    try {
      const response = await fetch('/api/mini-mvp/booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (response.status === 409) {
        await loadBookingSlots(bookingDate.value);
        setBookingStatus(data.error || 'Это время только что заняли. Выберите другое.', true);
        return;
      }
      if (!response.ok || data.ok !== true) {
        throw new Error(data.error || 'Не удалось подтвердить запись. Попробуйте ещё раз.');
      }

      addMessage(
        'Запись №' + data.booking_id + ' подтверждена на ' + data.date + ' в ' + data.time +
          '. Специалист свяжется с вами по организационным деталям.',
        'assistant'
      );
      bookingPanel.hidden = true;
      bookingForm.reset();
      bookingDate.value = data.date;
      loadBookingSlots(data.date);
    } catch (error) {
      setBookingStatus(error.message || 'Не удалось сохранить запись. Попробуйте позже.', true);
    } finally {
      bookingSubmit.textContent = 'Подтвердить запись';
      updateBookingSubmitState();
    }
  });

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

  form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const content = input.value.trim();
    if (!content || sendButton.disabled) return;

    addMessage(content, 'user');
    input.value = '';
    input.disabled = true;
    sendButton.disabled = true;
    sendButton.querySelector('span:first-child').textContent = 'Отвечаю…';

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
