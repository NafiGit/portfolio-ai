(() => {
  const $ = s => document.querySelector(s);
  const form = $('#booking');
  const days = $('.days');
  const time = $('#time');
  const reason = $('#reason');
  const email = $('#email');
  const submit = $('#send');
  const issue = $('#problem');
  const manual = $('#manual');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const dateName = new Intl.DateTimeFormat('en', {weekday:'long', month:'long',day:'numeric', year:'numeric'});
  const monthName = new Intl.DateTimeFormat('en', {month:'long',year:'numeric'});
  const localDate = new Intl.DateTimeFormat(undefined, {dateStyle:'full',timeStyle:'short',timeZone:zone});
  const pad = n => String(n).padStart(2,'0');
  const startOfDay = date => new Date(date.getFullYear(),date.getMonth(),date.getDate());
  const add = (date, n) => new Date(date.getFullYear(),date.getMonth(),date.getDate()+n);
  const inMonth = (date, n=0) => new Date(date.getFullYear(),date.getMonth()+n,1);
  const eligible = () => startOfDay(new Date(Math.floor(Date.now()/60000)*60000+60000));
  const nextQuarter = () => new Date(Math.ceil((Date.now()+60000)/900000)*900000);
  const setTime = date => time.value = pad(date.getHours())+':'+pad(date.getMinutes());
  const initial = nextQuarter();
  let selected = startOfDay(initial);
  let month = inMonth(selected);
  let busy = false;
  setTime(initial);
  $('#zone').textContent = '15 minutes. Any time in ' + zone.split('/').pop().replaceAll('_',' ').replace('Calcutta','Kolkata') + '.';

  function start() {
    const [hour, minute] = time.value.split(':').map(Number);
    const date = new Date(selected);
    date.setHours(hour, minute, 0, 0);
    // A skipped local time during a daylight-saving change is not a real slot.
    if (date.getHours() === hour && date.getMinutes() === minute && +startOfDay(date) === +selected) return date;
  }
  function updateHost() {
    const date = start();
    if (!date) return;
    const hour = date.getHours();
    const bubble = $('.host span');
    const words = hour<5 ? 'A night owl too?' : hour<11 ? 'I’ll bring the chai.' :
      hour<16 ? 'Lunch and a chat?' : hour<20 ? 'Tea break?' : 'One last chai?';
    if (words === bubble.textContent) return;
    bubble.textContent = words;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      $('.host img').animate([{transform:'none'},{transform:'rotate(12deg) translateY(-8px)'},{transform:'none'}],{duration:330});
    }
  }
  function clearError() {
    issue.hidden = manual.hidden = true;
  }
  function render(focusDate) {
    const today = startOfDay(new Date());
    const first = eligible();
    const firstOfMonth = inMonth(month);
    const last = add(inMonth(month,1),-1);
    const current = +inMonth(selected) === +firstOfMonth;
    const focus = focusDate || (current ? selected : new Date(Math.max(+firstOfMonth,+first)));
    $('#month').textContent = monthName.format(month);
    $('#prev').disabled = +month <= +inMonth(first);
    $('#today').disabled = +today < +first;
    $('#chosen').textContent = dateName.format(selected);
    days.replaceChildren();
    for (let n=1; n<=last.getDate(); n++) {
      const date = add(firstOfMonth,n-1);
      const day = document.createElement('button');
      day.type = 'button';
      day.textContent = n;
      day.disabled = date < first;
      day.tabIndex = +date === +focus ? 0 : -1;
      day.dataset.day = n;
      day.setAttribute('aria-pressed', +date === +selected);
      day.setAttribute('aria-label', dateName.format(date));
      if (+date === +today) day.setAttribute('aria-current','date');
      if (n === 1) day.style.gridColumnStart = (date.getDay()+6)%7+1;
      days.append(day);
    }
    if (focusDate) days.querySelector('[tabindex="0"]')?.focus({preventScroll:true});
  }
  function choose(date, focus) {
    if (date < eligible()) return render();
    selected = date;
    month = inMonth(date);
    if (!start() || start() <= Date.now()) {
      const soon = nextQuarter();
      if (+startOfDay(soon) === +selected) setTime(soon);
      else setTime(new Date(Date.now()+60000));
    }
    clearError();
    render(focus ? selected : null);
    updateHost();
  }
  days.addEventListener('click', e => {
    if (e.target.dataset.day) choose(add(month,Number(e.target.dataset.day)-1),true);
  });
  days.addEventListener('keydown', e => {
    const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
    if (!step) return;
    e.preventDefault();
    const date = add(month,Number(e.target.dataset.day)-1+step);
    if (date < eligible()) return;
    month = inMonth(date);
    render(date);
  });
  $('#prev').onclick = () => {month = inMonth(month,-1);render()};
  $('#next').onclick = () => {month = inMonth(month,1);render()};
  $('#today').onclick = () => choose(startOfDay(new Date()));
  $('#tomorrow').onclick = () => choose(add(startOfDay(new Date()),1));
  time.addEventListener('input',updateHost);
  const topics = [...document.querySelectorAll('.topics button')];
  const markTopic = () => topics.forEach(b => b.setAttribute('aria-pressed',reason.value === b.textContent));
  topics.forEach(b => b.onclick = () => {
    reason.value = b.textContent;
    markTopic();
    clearError();
  });
  reason.addEventListener('input', markTopic);
  form.addEventListener('input', clearError);
  function error(message, field) {
    issue.textContent = message;
    issue.hidden = false;
    field?.focus();
  }
  function emailFallback(date) {
    const body = reason.value.trim() + '\n\n15 minutes on ' + localDate.format(date) + ' ('+zone+')\n' + email.value.trim();
    manual.querySelector('a').href = 'mailto:nissarnahfid@gmail.com?subject=15-minute%20call&body=' + encodeURIComponent(body);
    manual.hidden = false;
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    clearError();
    const date = start();
    if (!date) return error('This time doesn’t exist in your time zone. Pick another time.', time);
    if (date <= Date.now()) return error('Choose a time in the future.', time);
    if (!reason.value.trim()) return error('Add a reason or choose a topic.',reason);
    if (document.documentElement.hasAttribute('data-preview-only') || location.protocol === 'file:') {
      error('This offline copy can’t send bookings. Use the email link below.');
      return emailFallback(date);
    }
    const data = {start:date.toISOString(),timeZone:zone,reason:reason.value.trim(),email:email.value.trim(),website:$('#website').value};
    busy = true;
    form.inert = true;
    submit.disabled = true;
    submit.textContent = 'Sending…';
    try {
      const response = await fetch('/api/book', {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
        signal:AbortSignal.timeout(14000),redirect:'error'
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) {
        if (result.error === 'past_start') return error('That time just passed. Choose a later one.');
        if (result.error === 'invalid_email') return error('Check your email address.');
        if (result.error === 'invalid_reason') return error('Add a short reason for the call.');
        if (response.status === 429) {
          error('Too many requests. Please try again later or email me.');
          return emailFallback(date);
        }
        throw new Error('Booking unavailable');
      }
      $('#when').textContent = localDate.format(date) + ' (' + zone.replaceAll('_',' ') + ')';
      $('#reply').textContent = data.email;
      form.hidden = true;
      $('.sent').hidden = false;
      $('.intro h1').textContent = 'Thanks!';
      $('.host span').textContent = 'Chai it is.';
      $('.sent h2').focus();
    } catch {
      error('I couldn’t confirm delivery. Try again or email me.');
      emailFallback(date);
    } finally {
      form.inert = false;
      submit.disabled = busy = false;
      submit.textContent = 'Send booking';
    }
  });
  render();
  updateHost();
  markTopic();
  form.hidden = false;
})();
