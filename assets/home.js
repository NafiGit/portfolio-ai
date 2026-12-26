(function(){
  const menu = document.querySelector('nav details');
  document.addEventListener('click', event => {
    if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  menu.addEventListener('focusout', e => {
    if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false;
  });

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-height: 615px)');
  const root = document.querySelector('#intro');
  const stage = root.querySelector('.stage');
  const welcome = root.querySelector('.welcome');
  const sentence = root.querySelector('.sentence');
  const shelf = root.querySelector('.shelf');
  const faces = Array.from(root.querySelectorAll('.cast img'));
  const words = [];
  // Keep each illustration with the word it follows, even when the text wraps.
  for (const node of [...sentence.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    const fragments = node.textContent.split(/(\s+)/).map(piece => {
      if (!piece.trim()) return document.createTextNode(piece);
      const word = document.createElement('span');
      word.className = 'word';
      word.textContent = piece;
      words.push(word);
      return word;
    });
    node.replaceWith(...fragments);
  }
  for (const slot of [...sentence.querySelectorAll('.slot')]) {
    const last = slot.previousElementSibling;
    const keep = document.createElement('span');
    keep.className = 'keep';
    last.before(keep);
    keep.append(last, slot);
    const tail = keep.nextElementSibling;
    if (tail && /^[.,]$/.test(tail.textContent)) keep.append(tail);
  }
  const clip = n => Math.min(1, Math.max(0, n));
  const part = (n, a, b) => clip((n-a)/(b-a));
  const ease = t => t < .5 ? 4*t*t*t : 1-4*(1-t)**3;
  const mix = (a,b,t) => a+(b-a)*t;
  const slots = [...sentence.querySelectorAll('.slot')];
  const targets = [...shelf.querySelectorAll('a span')];
  targets.forEach((target,i) => target.append(faces[i].cloneNode()));
  const copy = document.createElement('div');
  copy.className = 'story-copy';
  const plain = document.createElement('p');
  plain.className = 'sentence plain';
  plain.setAttribute('aria-hidden','true');
  plain.textContent = sentence.textContent;
  sentence.before(copy);
  copy.append(sentence,plain);

  const debug = location.protocol === 'file:' ? new URLSearchParams(location.search).get('p') : null;
  const pose = debug !== null && Number.isFinite(+debug) ? clip(+debug) : null;
  let paths, distance, top, storyOffset, progress = 0, goal = 0, velocity = 0, frame, last;
  function draw(p) {
    const fade = part(p,0,.125);
    welcome.style.opacity = 1-fade;
    welcome.style.transform = 'translateY('+(-60*fade)+'px)';
    welcome.inert = fade > .85;
    const land = part(p,.77,.92);
    shelf.style.opacity = land;
    shelf.inert = land < .82;
    // Center the illustrated sentence until the shortcut row needs the space.
    const shift = storyOffset * (1 - ease(part(p,.69,.82)));
    sentence.style.transform = 'translateY('+shift+'px)';
    sentence.style.opacity = part(p,.105,.19)*(1-part(p,.76,.84));
    plain.style.opacity = part(p,.84,.92);
    plain.style.transform = 'translateY('+(1-land)*12+'px)';
    words.forEach((word,i) => {
      const t = part(p,.12+i*.43/words.length,.20+i*.43/words.length);
      word.style.opacity = .12 + .88*t;
      word.style.transform = 'translateY('+(1-t)*8+'px)';
    });
    faces.forEach((face,i) => {
      const [start,middle,end] = paths[i];
      const a = ease(part(p,.08+.082*i,.275+.082*i));
      const b = ease(part(p,.755+.022*i,.90+.022*i));
      const landed = b >= .999;
      targets[i].classList.toggle('landed',landed);
      face.style.visibility = landed ? 'hidden' : 'visible';
      const [x,y,size] = start.map((v,k) => mix(mix(v,middle[k],a),end[k],b));
      const lift = Math.sin(Math.PI*a)*start[2]*.25+Math.sin(Math.PI*b)*end[2]*.22;
      const angle = (i-2)*4.5*(1-a) + Math.sin(Math.PI*b)*(i%2?8:-8);
      face.style.transform = 'translate3d('+(x-start[0])+'px,'+(y-start[1]-lift+shift*a*(1-b))+'px,0) rotate('+angle+'deg) scale('+size/start[2]+')';
    });
  }

  // Exact critically damped spring step. Keep the same response at 60 and 120 Hz.
  function tick(now) {
    const dt = Math.max(0,Math.min(.08,(now-last)/1000));
    last = now;
    const offset = progress-goal;
    const rate = 18;
    const impulse = velocity+rate*offset;
    const decay = Math.exp(-rate*dt);
    velocity = (velocity-rate*impulse*dt)*decay;
    progress = goal+(offset+impulse*dt)*decay;
    if (Math.abs(progress-goal)<.00005 && Math.abs(velocity)<.001) {
      progress = goal;
      velocity = frame = 0;
    } else frame = requestAnimationFrame(tick);
    draw(clip(progress));
  }
  function measure() {
    cancelAnimationFrame(frame);
    frame = velocity = 0;
    paths = null;
    const active = !motion.matches && !compact.matches;
    root.classList.toggle('moving',active);
    for (const el of [welcome,sentence,plain,shelf,...words,...faces]) el.removeAttribute('style');
    welcome.inert = shelf.inert = false;
    if (!active) return;
    const bounds = stage.getBoundingClientRect();
    const safeTop = bounds.top + document.querySelector('header').offsetHeight;
    const fits = [welcome,root.querySelector('.cast'),copy,shelf].every(el=>{
      const r = el.getBoundingClientRect();
      return r.top >= safeTop && r.bottom <= bounds.bottom && (el.classList.contains('cast') || el.scrollWidth <= el.clientWidth+1);
    });
    if (!fits) {
      root.classList.remove('moving');
      return;
    }
    distance = root.offsetHeight - stage.offsetHeight;
    top = root.getBoundingClientRect().top + scrollY;
    const center = el => {
      const r = el.getBoundingClientRect();
      return [r.left+r.width/2,r.top+r.height/2,r.width];
    };
    storyOffset = (shelf.getBoundingClientRect().bottom - copy.getBoundingClientRect().bottom) / 2;
    paths = faces.map((face,i) => [center(face),center(slots[i]),center(targets[i])]);
    draw(progress = goal = pose ?? clip((scrollY-top)/distance));
  }
  // Save section positions before a rotation changes both the intro height
  // and the number of columns in the sections below it.
  const sections = [...document.querySelectorAll('main > section:not(#intro), footer')];
  function positions() {
    const inset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    return [0, ...sections.map(el=>scrollY + el.getBoundingClientRect().top - inset)];
  }
  let previousY = scrollY, previous;
  function resize() {
    measure();
    const next = positions();
    if (previous && previousY > 0 && pose === null) {
      let i = 0;
      while (previous[i+1] <= previousY) i++;
      const start = previous[i], end = previous[i+1];
      const y = end ? mix(next[i],next[i+1],part(previousY,start,end)) : next[i]+previousY-start;
      if (Math.abs(y-scrollY) > 1) scrollTo({top:y,behavior:'instant'});
      if (paths) draw(progress = goal = clip((scrollY-top)/distance));
    }
    previousY = scrollY;
    previous = next;
  }
  addEventListener('scroll',()=>{
    previousY = scrollY;
    if (!paths || pose !== null) return;
    goal = clip((scrollY-top)/distance);
    if (!frame && goal !== progress) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  },{passive:true});
  addEventListener('resize',resize);
  motion.addEventListener('change',resize);
  measure();
  previous = positions();
  document.fonts.ready.then(measure);
  document.fonts.addEventListener('loadingdone',measure);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(()=>{
      measure();
    });
    [welcome,copy,shelf].forEach(el=>observer.observe(el));
    const layout = new ResizeObserver(()=>{ previous = positions(); });
    [root,...sections].forEach(el=>layout.observe(el));
  }
})();

/* Nbyula. These small examples stay on the device. */
(() => {
  const section = document.querySelector('#nbyula');
  const stage = section.querySelector('.nb-stage');
  const topics = [...stage.querySelectorAll('.nb-topics button')];
  const stories = topics.map(item => document.getElementById(item.getAttribute('aria-controls')));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = matchMedia('(min-width:961px) and (min-height:700px)');
  let selected = 0, pinned = false, manual = false, frame;
  const speak = (story, text) => {
    const bubble = story.querySelector('.nb-actor span');
    bubble.textContent = text;
    if (motion.matches) return;
    story.querySelector('img').animate([
      { transform:'none' }, { transform:'translateY(-16px) rotate(-9deg)', offset:.42 },
      { transform:'translateY(2px) rotate(4deg)', offset:.78 }, { transform:'none' }
    ], {duration:440, easing:'ease-out'});
    bubble.animate([{scale:'.82',opacity:0},{scale:'1',opacity:1}],{duration:250});
  };
  function select(index) {
    selected = index;
    topics.forEach((item,i) => {
      item.setAttribute('aria-pressed',i===index);
      stories[i].hidden = i!==index;
    });
  }
  topics.forEach((item,i) => {
    item.addEventListener('click', () => {
      manual = true;
      select(i);
      remember(stories[i].id);
    });
    item.addEventListener('keydown', event => {
      const to = {ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:topics.length-1}[event.key];
      if (to === undefined) return;
      event.preventDefault();
      const target = topics[(to+topics.length)%topics.length];
      target.focus({preventScroll:true});
      target.click();
    });
  });
  const replies = ['A useful reply stays up.', 'Three files sorted!', 'The slot is free.', '', 'Your turn to review.'];
  stories.forEach((story,i) => {
    const initial = story.querySelector('.nb-actor span').textContent;
    const button = story.querySelector('[data-repeat]');
    if (button) {
      const action = button.textContent;
      button.addEventListener('click', () => {
        const done = story.classList.toggle('done');
        button.textContent = done ? button.dataset.repeat : action;
        speak(story,done ? replies[i] : initial);
      });
    }
  });
  // Original, local practice examples. The catalogue figures refer to GMAT only.
  const samples = {
    SAT: ['If 3x + 2 = 20, what is x?', ['4','6','8'], 1, '3 × 6 + 2 = 20.', 'Subtract 2 first.'],
    GRE: ['The report was concise. Which word means the same thing?', ['Brief','Vague','Long'], 0, 'Concise means brief and clear.', 'Think of a short report.'],
    TOEFL: ['“The class was postponed.” When will it meet?', ['Earlier','On time','Later'], 2, 'Postponed means moved to a later time.', 'The date moved back.'],
    GMAT: ['What’s the remainder when you divide 7² by 5?', ['1','2','4'], 2, '49 = 9 × 5 + 4.', 'Try subtracting 45 from 49.'],
    DMAT: ['A book costs ₹400. What is the price after 15% off?', ['₹320','₹340','₹360'], 1, '15% of ₹400 is ₹60. You pay ₹340.', 'Find 10%, then add another 5%.']
  };
  const exam = section.querySelector('#nb-exam');
  const subjects = [...exam.querySelectorAll('.exam-list button')];
  const answers = [...exam.querySelectorAll('.nb-options button')];
  const result = exam.querySelector('.nb-answer');
  let subject = 'GMAT';
  function chooseExam(name) {
    subject = name;
    const [question,choices] = samples[name];
    subjects.forEach(btn => btn.setAttribute('aria-pressed',btn.textContent===name));
    exam.querySelector('.nb-console p').textContent = question;
    answers.forEach((btn,i) => {
      btn.textContent = choices[i];
      btn.setAttribute('aria-pressed','false');
    });
    exam.classList.remove('done');
    result.textContent = 'Choose an answer.';
    speak(exam,'Try this one.');
  }
  subjects.forEach(btn => btn.addEventListener('click', () => {
    chooseExam(btn.textContent);
    remember('nb-exam');
  }));
  answers.forEach((option,i) => option.addEventListener('click', () => {
    const [, ,index,explanation,hint] = samples[subject];
    const correct = i===index;
    answers.forEach(btn => btn.setAttribute('aria-pressed',btn===option));
    exam.classList.toggle('done',correct);
    result.textContent = correct ? explanation : hint;
    speak(exam,correct ? 'You got it!' : 'Try again.');
  }));
  function remember(id) {
    const hash = id==='nb-exam' ? id+'-'+subject.toLowerCase() : id;
    history.replaceState(history.state,'','#'+hash);
  }
  function fromLink() {
    const hash = location.hash.slice(1);
    const name = hash.startsWith('nb-exam-') ? hash.slice(8).toUpperCase() : '';
    const index = stories.findIndex(story=>story.id===(samples[name] ? 'nb-exam' : hash));
    if (index<0) return;
    manual = true;
    select(index);
    if (samples[name]) chooseExam(name);
    requestAnimationFrame(()=>section.scrollIntoView({behavior:'instant'}));
  }
  stage.querySelector('.nb-lab').classList.add('ready');
  select(0);
  addEventListener('hashchange',fromLink);
  fromLink();

  // Keep the examples in view on taller screens. Manual choices win until exit.
  function measure() {
    const height = stage.offsetHeight;
    pinned = wide.matches && !motion.matches && height+108 <= innerHeight;
    section.classList.toggle('pinned',pinned);
    stage.style.setProperty('--nb-height',height+'px');
    queue();
  }
  function update() {
    frame = 0;
    const bounds = section.getBoundingClientRect();
    if (bounds.top >= innerHeight || bounds.bottom <= 0) manual = false;
    if (!pinned || manual || stage.contains(document.activeElement)) return;
    const progress = (88-bounds.top)/(bounds.height-innerHeight+88);
    const index = Math.min(topics.length-1,Math.max(0,Math.floor(progress*topics.length)));
    if (index!==selected) select(index);
  }
  function queue() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  addEventListener('scroll',queue,{passive:true});
  addEventListener('resize',measure);
  motion.addEventListener('change',measure);
  measure();
  document.fonts.ready.then(measure);
})();

// The guide follows the item being explored, including keyboard and touch input.
(() => {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const originals = [...document.querySelectorAll('.cast img')];
  const finale = document.querySelector('.return-link span');
  originals.forEach(img => finale.append(img.cloneNode()));

  const guides = [];
  function guide(group, target, source) {
    const area = document.querySelector(group);
    const items = [...area.querySelectorAll(target)];
    const sticker = source.cloneNode();
    sticker.className = 'helper';
    sticker.setAttribute('aria-hidden','true');
    let current;
    function move(item) {
      if (!item || item===current) return;
      const before = current && sticker.getBoundingClientRect();
      current = item;
      item.append(sticker);
      if (motion.matches || !sticker.animate) return;
      sticker.getAnimations().forEach(a=>a.cancel());
      const after = sticker.getBoundingClientRect();
      const dx = before ? before.x-after.x : 0;
      const dy = before ? before.y-after.y : 36;
      const jump = Math.abs(dy) > 100 || Math.abs(dx) > 350;
      sticker.animate([
        {transform:'translate('+dx+'px,'+dy+'px) rotate(-12deg)', opacity:before ? 1 : 0},
        {transform:'translate('+dx*.42+'px,'+(dy*.42-32)+'px) rotate(10deg) scale('+(jump ? .55 : 1.08)+')',opacity:jump ? .15 : 1,offset:.45},
        {transform:'translateY(2px)',opacity:1,offset:.85},
        {transform:'rotate(8deg)',opacity:1}
      ],{duration:450,easing:'ease-out'});
    }
    for (const el of items) {
      el.addEventListener('pointerenter',()=>move(el));
      el.addEventListener('focusin',()=>move(el));
    }
    guides.push(() => {
      const bounds = area.getBoundingClientRect();
      if (bounds.top > innerHeight || bounds.bottom < 0) return;
      const focused = area.querySelector(':focus-visible')?.closest(target);
      if (focused) return move(focused);
      const t = Math.max(0,(innerHeight*.8-bounds.top)/(bounds.height+innerHeight*.45));
      move(items[Math.min(items.length-1,Math.floor(t*items.length))]);
    });
  }
  guide('#work .work-top','.proj',originals[0]);
  guide('#cloud-security .cloud-papers','[data-paper]',originals[2]);
  guide('#experience','.job',originals[0]);
  guide('#personal .prints','figure',document.querySelector('.hello img'));
  guide('#demos .work-top','.proj',originals[1]);

  let frame;
  function render() {
    frame = 0;
    for (const update of guides) update();
    const {top, height} = finale.getBoundingClientRect();
    if (top > innerHeight && !motion.matches) return;
    const travel = Math.min(88, height);
    [...finale.children].forEach((img,i)=>{
      const t = motion.matches || !travel ? 1 : Math.min(1,Math.max(0,(innerHeight-top)/travel-i*.1));
      img.style.transform = 'translateY('+((1-t)*75-Math.sin(t*Math.PI)*22)+'px) rotate('+((i-2)*(1-t)*18)+'deg)';
      img.style.opacity = t;
    });
  }
  function queue() { if (!frame) frame = requestAnimationFrame(render); }
  addEventListener('scroll',queue,{passive:true});
  addEventListener('resize',queue);
  motion.addEventListener('change',queue);
  render();
})();

/* zooni */
(() => {
  const section = document.querySelector('#zooni');
  const figure = section.querySelector('figure');
  const video = section.querySelector('video');
  const words = section.querySelectorAll('audio');
  const status = section.querySelector('[role="status"]');
  const sound = figure.querySelector('button');
  const notice = figure.querySelector('small');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false, stopped = false;
  const audible = () => !video.muted && video.volume > 0;
  function updateSound() {
    if (!audible()) sound.textContent = 'Watch with sound';
    else if (video.ended) sound.textContent = 'Replay with sound';
    else if (!video.paused) sound.textContent = 'Pause walkthrough';
    else sound.textContent = video.currentTime ? 'Resume with sound' : 'Watch with sound';
  }
  const sync = () => {
    if (!visible || document.hidden) video.pause();
    else if (video.muted && !motion.matches && !navigator.connection?.saveData && !stopped) {
      video.play().catch(() => {});
    }
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .25;
      sync();
    }, {threshold: .25}).observe(figure);
  }
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', () => {
    if (motion.matches && video.muted) video.pause();
    else sync();
  });
  video.addEventListener('pause', () => {
    if (visible && !document.hidden) stopped = true;
    updateSound();
  });
  const silenceWords = () => words.forEach(word => word.pause());
  video.addEventListener('playing', () => {
    stopped = false;
    notice.textContent = '';
    if (audible()) silenceWords();
    updateSound();
  });
  video.addEventListener('ended', updateSound);
  video.addEventListener('volumechange', () => {
    if (audible()) {
      video.loop = false;
      if (!video.paused) silenceWords();
    }
    updateSound();
  });
  sound.addEventListener('click', () => {
    if (audible() && !video.paused) {
      video.pause();
      updateSound();
      return;
    }
    silenceWords();
    if (!audible() || video.ended) video.currentTime = 0;
    if (!video.volume) video.volume = 1;
    video.muted = false;
    video.loop = false;
    (figure.offsetHeight < innerHeight - 88 ? figure : video).scrollIntoView({block:'center', behavior:'instant'});
    video.play().catch(error => {
      if (error.name !== 'AbortError') notice.textContent = 'Use the video controls to start the review.';
      updateSound();
    });
    updateSound();
    window.nnTrack?.('reel_sound_on', {clip:'zooni'});
  });
  const teacher = section.querySelector('.word-guide');
  words.forEach((word, index) => {
    const button = word.closest('button');
    button.addEventListener('click', () => {
      status.textContent = '';
      teacher.style.setProperty('--word', index);
      if (!video.muted) video.pause();
      silenceWords();
      word.currentTime = 0;
      word.play().catch(error => {
        if (error.name !== 'AbortError') status.textContent = 'Could not play this word. Please try again.';
      });
    });
    word.addEventListener('playing', () => button.classList.add('playing'));
    word.addEventListener('pause', () => button.classList.remove('playing'));
  });
})();

/* writing */
(() => {
  const chart = document.querySelector('#writing svg');
  if (!chart) return;
  const slider = document.querySelector('#writing .daily-chart input');
  const line = chart.querySelector('polyline');
  const points = line.points;
  const sticker = document.querySelector('#writing .chart-guide');
  const marker = chart.querySelector('.point');
  const guide = chart.querySelector('.guide');
  const reading = chart.querySelector('.reading');
  const counts = slider.dataset.counts.split(' ');
  const date = new Date(slider.dataset.start);
  const format = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', timeZone:'UTC'});
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame, observer;
  function place({x, y}) {
    marker.setAttribute('x', x - 5);
    marker.setAttribute('y', y - 5);
    guide.setAttribute('x1', x);
    guide.setAttribute('x2', x);
    guide.setAttribute('y1', y);
    // Move the sticker to the right of the steep first few points, clear of the axis labels.
    sticker.style.left = (x + Math.max(0, 138 - x) * .55) / chart.viewBox.baseVal.width * 100 + '%';
    sticker.style.top = Math.min(y + 40, 127) / chart.viewBox.baseVal.height * 100 + '%';
  }
  function showDay() {
    if (observer) {
      observer.disconnect();
      observer = null;
      cancelAnimationFrame(frame);
      chart.classList.remove('waiting', 'drawing');
      line.style.strokeDashoffset = '';
    }
    const i = slider.valueAsNumber;
    const day = format.format(date.getTime() + i * 86400000);
    reading.textContent = counts[i] + ' followers on ' + day + ' ' + date.getUTCFullYear();
    slider.setAttribute('aria-valuetext', day + ' ' + date.getUTCFullYear() + ', ' + counts[i] + ' followers');
    place(points.getItem(i));
  }
  slider.addEventListener('input', showDay);
  slider.addEventListener('focus', showDay);
  slider.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const bounds = slider.getBoundingClientRect();
    slider.value = Math.round((event.clientX - bounds.left) / bounds.width * slider.max);
    showDay();
  });
  slider.hidden = false;
  showDay();
  if (chart.getBoundingClientRect().top < innerHeight || !('IntersectionObserver' in window) || motion.matches) return;
  chart.classList.add('waiting');
  place(points.getItem(0));
  reading.textContent = 'Followers';
  motion.addEventListener('change', showDay, {once:true});
  observer = new IntersectionObserver(entries => {
    if (!observer || !entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    chart.classList.replace('waiting', 'drawing');
    const length = line.getTotalLength();
    const start = performance.now();
    function draw(now) {
      const t = Math.max(0, (now - start) / 1550);
      if (t >= 1) return showDay();
      const progress = 1 - (1 - t) ** 2;
      line.style.strokeDashoffset = 1 - progress;
      place(line.getPointAtLength(length * progress));
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
  }, {threshold: .2});
  observer.observe(chart);
})();

/* research */
(() => {
  const lab = document.querySelector('#research .ks-lab');
  const tabs = [...lab.querySelectorAll('[role="tab"]')];
  const panels = tabs.map(tab => document.getElementById(tab.getAttribute('aria-controls')));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const words = [...document.querySelectorAll('#zooni .listen button')].map((button, i) => ({
    audio: button.querySelector('audio'),
    text: button.querySelector('bdi'),
    name: button.querySelector('small').textContent,
    sound: ['zūn', 'chāy', 'pōsh'][i],
    picture: ['🌙', '☕', '🌸'][i]
  }));
  let playback;
  function stopSample() {
    if (!playback) return;
    playback.control.classList.remove('sounding');
    playback.audio.pause();
    playback = null;
  }
  words.forEach(({audio}) => audio.addEventListener('pause', () => {
    if (audio.paused && playback?.audio === audio) stopSample();
  }));
  function showTopic(index, share = false) {
    stopSample();
    tabs.forEach((tab, i) => {
      tab.tabIndex = index === i ? 0 : -1;
      tab.setAttribute('aria-selected', index === i);
      panels[i].hidden = index !== i;
    });
    if (share) history.replaceState(history.state, '', '#' + panels[index].id);
  }
  tabs.forEach((tab, i) => {
    panels[i].setAttribute('role', 'tabpanel');
    panels[i].setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => showTopic(i, true));
    tab.addEventListener('keydown', event => {
      const next = {ArrowLeft:i-1, ArrowRight:i+1, Home:0, End:tabs.length-1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const index = (next + tabs.length) % tabs.length;
      showTopic(index, true);
      tabs[index].focus();
    });
  });
  const speech = lab.querySelector('#kashmiri-speech');
  const topicIndex = () => panels.findIndex(panel => location.hash === '#' + panel.id);
  lab.classList.add('ready');
  const initial = topicIndex();
  showTopic(Math.max(0, initial));
  if (initial >= 0) document.fonts.ready.then(() => requestAnimationFrame(() => {
    if (topicIndex() === initial) lab.scrollIntoView({block:'start', behavior:'instant'});
  }));
  // Reveal the anchor before native navigation, even on a second click with the same hash.
  document.querySelectorAll('a[href="#kashmiri-speech"]').forEach(link =>
    link.addEventListener('click', () => showTopic(panels.indexOf(speech))));
  window.addEventListener('hashchange', () => {
    const index = topicIndex();
    if (index < 0 || !panels[index].hidden) return;
    showTopic(index);
    panels[index].scrollIntoView({block:'start'});
  });

  function react(panel, line, reply) {
    panel.querySelector('[role="status"]').textContent = line;
    panel.querySelector('.ks-actor span').textContent = reply;
    if (motion.matches) return;
    panel.querySelector('.ks-actor img').animate([
      {transform:'none'}, {transform:'translateY(-12px) rotate(-8deg)'},
      {transform:'rotate(4deg)'}, {transform:'none'}
    ], {duration:430, easing:'ease-out'});
  }
  lab.querySelectorAll('[data-again]').forEach(button => {
    const panel = button.closest('article');
    const action = button.textContent;
    const message = panel.querySelector('[role="status"]').textContent;
    const greeting = panel.querySelector('.ks-actor span').textContent;
    button.addEventListener('click', () => {
      const done = panel.classList.toggle('changed');
      button.textContent = done ? button.dataset.again : action;
      panel.querySelectorAll('.ks-word bdi + bdi').forEach(marked => {
        marked.hidden = !done;
        marked.previousElementSibling.hidden = done;
      });
      react(panel, done ? button.dataset.result : message, done ? button.dataset.reply : greeting);
    });
  });

  function play(panel, word, control) {
    stopSample();
    words.forEach(item => item.audio.pause());
    const request = {audio:word.audio, control};
    playback = request;
    word.audio.currentTime = 0;
    word.audio.play().then(() => {
      if (playback === request) control.classList.add('sounding');
    }).catch(error => {
      if (playback !== request) return;
      stopSample();
      if (error.name !== 'AbortError') react(panel, 'Audio unavailable. Please try again.', 'Try again.');
    });
  }
  const quiz = lab.querySelector('#ks-zooni');
  const listen = quiz.querySelector('.ks-play');
  let question = 0, answered = false;
  listen.addEventListener('click', () => {
    if (answered) question = (question + 1) % words.length;
    answered = false;
    listen.textContent = 'Play again';
    quiz.querySelectorAll('.ks-choices button').forEach(button => button.disabled = false);
    react(quiz, 'Choose the picture that matches.', 'What did you hear?');
    play(quiz, words[question], listen);
  });
  lab.querySelectorAll('.ks-choices').forEach(row => {
    const panel = row.closest('article');
    words.forEach((word, i) => {
      const option = document.createElement('button');
      option.type = 'button';
      if (panel === quiz) {
        option.disabled = true;
        option.textContent = word.picture;
        option.setAttribute('aria-label', word.name);
        option.addEventListener('click', () => {
          answered = i === question;
          if (!answered) return react(panel, 'Try another picture.', 'Listen again!');
          react(panel, word.sound + ' means ' + word.name.toLowerCase() + '.', 'You got it!');
          listen.textContent = 'Play next word';
          listen.focus({preventScroll:true});
          row.querySelectorAll('button').forEach(button => button.disabled = true);
        });
      } else if (panel === speech) {
        option.append(word.text.cloneNode(true), word.name);
        option.setAttribute('aria-label', 'Play ' + word.sound + ', ' + word.name);
        option.addEventListener('click', () => {
          react(panel, word.sound + ' means ' + word.name.toLowerCase() + '.', word.sound + '!');
          play(panel, word, option);
        });
      } else {
        option.append(word.text.cloneNode(true), word.sound);
        option.addEventListener('click', () => {
          react(panel, word.sound + ' means ' + word.name.toLowerCase() + '.', i === 1 ? 'That’s the one!' : 'Try another word.');
        });
      }
      row.append(option);
    });
  });
})();

/* gmat */
(() => {
  const deck = document.querySelector('#gmat .lessons');
  const videos = deck.querySelectorAll('video');
  const viewer = document.querySelector('#gmat .lesson-viewer');
  if (!viewer.showModal || !('IntersectionObserver' in window)) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const profile = deck.querySelector('.lesson-profile');
  const teacher = deck.querySelector('.teacher');
  const cards = [...deck.querySelectorAll('figure')];
  let picked, rows, frame, slide;
  function pick(card, resize = false) {
    if (!resize && picked === card) return;
    // Keep the link in a fixed tab order and the whole speech bubble inside the grid.
    const left = card.offsetLeft + (card.offsetWidth - teacher.offsetWidth) / 2;
    const x = Math.max(12, Math.min(left, deck.clientWidth - profile.offsetWidth - 12));
    const y = card.offsetTop - profile.offsetHeight - 6;
    const glide = !resize && !motion.matches && picked?.offsetTop === card.offsetTop;
    const from = glide && getComputedStyle(profile).transform;
    slide?.cancel();
    profile.style.top = y + 'px';
    profile.style.transform = `translateX(${x}px)`;
    if (glide && profile.animate) {
      slide = profile.animate([{transform:from}, {transform:profile.style.transform}], {duration:340, easing:'ease-out'});
    }
    teacher.style.setProperty('--lean', cards.indexOf(card) % 2 ? '5deg' : '-5deg');
    picked?.classList.remove('picked');
    picked = card;
    picked.classList.add('picked');
  }
  function holdLink() {
    if (profile.matches(':hover,:focus-within')) {
      if (slide?.playState === 'running') slide.pause();
    } else if (slide?.playState === 'paused') slide.play();
  }
  for (const event of ['pointerenter','pointerleave','focusin','focusout']) profile.addEventListener(event, holdLink);

  // Measure the untransformed grid so the fan stays in step with each row.
  function measure() {
    rows = [];
    for (const card of cards) {
      if (rows.at(-1)?.top !== card.offsetTop) rows.push({top:card.offsetTop, cards:[]});
      rows.at(-1).cards.push(card);
    }
    pick(picked || cards[0], true);
    update();
  }
  function update() {
    frame = 0;
    if (viewer.open) return;
    if (motion.matches) {
      cards.forEach(card => card.style.removeProperty('transform'));
      return;
    }
    const {top, bottom, width} = deck.getBoundingClientRect();
    const height = innerHeight;
    if (bottom < 0 || top > height) return;
    let active = rows[0];
    for (const row of rows) {
      const y = top + row.top;
      if (y <= height * .56) active = row;
      const t = Math.min(1, Math.max(0, (height - y) / Math.min(330, height * .42)));
      const fold = 1 - t * t * (3 - 2 * t);
      row.cards.forEach((card, index) => {
        const side = index / (row.cards.length - 1) * 2 - 1;
        const x = -side * width * .14 * fold;
        const drop = (12 + Math.abs(side) * 46) * fold;
        card.style.transform = fold
          ? `translate(${x}px,${drop}px) rotate(${-side * 9 * fold}deg) scale(${1 - fold * .58})`
          : '';
      });
    }
    if (profile.matches(':hover,:focus-within')) return;
    const focused = deck.querySelector('button:focus-visible');
    const progress = (.64 - (top + active.top) / height) / .47;
    const index = Math.floor(progress * active.cards.length);
    pick(focused?.closest('figure') || active.cards[Math.max(0, Math.min(active.cards.length - 1, index))]);
  }
  function schedule() {
    if (!frame && !motion.matches) frame = requestAnimationFrame(update);
  }

  const visible = new Set();
  const paused = new WeakSet();
  let autoplayBlocked = false;
  function sync() {
    const stop = motion.matches || navigator.connection?.saveData || autoplayBlocked || viewer.open || document.hidden;
    for (const video of videos) {
      if (stop || paused.has(video) || !visible.has(video)) video.pause();
      else if (video.paused) video.play().catch(error => {
        if (error.name !== 'NotAllowedError' || autoplayBlocked) return;
        autoplayBlocked = true;
        sync();
      });
    }
  }
  const player = viewer.querySelector('video');
  const title = viewer.querySelector('h3');
  let playing;
  videos.forEach(video => {
    video.controls = false;
    const card = video.closest('figure');
    const caption = card.querySelector('figcaption');
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.textContent = caption.textContent;
    expand.setAttribute('aria-label', 'Enlarge preview of ' + expand.textContent);
    expand.setAttribute('aria-haspopup', 'dialog');
    caption.replaceChildren(expand);
    card.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && !profile.matches(':focus-within')) pick(card); });
    expand.addEventListener('focus', () => pick(card));
    expand.addEventListener('click', () => {
      pick(card);
      playing = video;
      title.textContent = expand.textContent;
      player.poster = video.poster;
      player.src = video.src;
      if (paused.has(video)) player.currentTime = video.currentTime;
      viewer.showModal();
      sync();
      player.play().catch(() => {});
    });
  });
  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target !== viewer) return;
    const bounds = viewer.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) viewer.close();
  });
  viewer.addEventListener('close', () => {
    // An individual pause in the player sticks when the visitor returns to the grid.
    if (player.paused && !player.ended && player.currentTime > 0) {
      paused.add(playing);
      playing.currentTime = player.currentTime;
    } else paused.delete(playing);
    player.pause();
    player.currentTime = 0;
    sync();
  });
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.intersectionRatio >= .4) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    sync();
  }, {threshold: .4});
  videos.forEach(video => observer.observe(video));
  window.addEventListener('scroll', schedule, {passive:true});
  window.addEventListener('resize', measure);
  if ('ResizeObserver' in window) {
    const resize = new ResizeObserver(measure);
    resize.observe(deck);
    resize.observe(profile);
  }
  motion.addEventListener('change', () => { measure(); sync(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) player.pause();
    sync();
  });
  measure();
  sync();
})();
