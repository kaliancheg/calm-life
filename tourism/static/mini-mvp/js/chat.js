(function () {
  'use strict';

  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendButton = document.getElementById('send-btn');
  const messagesElement = document.getElementById('chat-messages');
  const conversation = [];
  const maxHistory = 12;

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
