'use strict';

const form = document.querySelector('form');
const statusMessage = document.querySelector('#status');
const token = location.hash.slice(1);

async function send(action, data = {}) {
  const response = await fetch('/api/freelancers/public/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...data, token }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Die Anfrage ist fehlgeschlagen.');
}

send('check').then(() => {
  statusMessage.textContent = '';
  form.hidden = false;
}).catch(error => { statusMessage.textContent = error.message; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  statusMessage.textContent = 'Daten werden übertragen …';
  try {
    await send('submit', Object.fromEntries(new FormData(form)));
    form.reset();
    form.hidden = true;
    history.replaceState(null, '', location.pathname);
    statusMessage.textContent = 'Danke, deine Angaben sind eingegangen.';
  } catch (error) {
    statusMessage.textContent = error.message;
    statusMessage.scrollIntoView({ block: 'center' });
  } finally {
    button.disabled = false;
  }
});
