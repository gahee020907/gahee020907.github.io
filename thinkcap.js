(() => {
  const $ = id => document.getElementById(id);
  const form = document.querySelector('.reader form');
  const passage = [
    'A class tried a new reading app.',
    'Students finished the passage faster.',
    'They all understood more.',
    'The school should adopt the app.'
  ];
  const rows = passage.map(text => {
    const li = document.createElement('li');
    li.textContent = text;
    $('lines').append(li);
    return li;
  });
  let marks, notes, current, start, entered, sample, history, data, finished;
  function event(type, now, details) {
    data.eventLog.push({type, timestamp: now, msSinceStart: now - start, ...details});
    history.push([type, current, now - start + ' ms', details.status === null ? 'removed' : '']);
  }
  function initialise(now, example = false) {
    sample = example;
    finished = false;
    current = 0;
    marks = passage.map(() => null);
    notes = passage.map(() => '');
    history = [];
    start = entered = now;
    data = {lineDwellTimes: [], eventLog: []};
    form.hidden = true;
    $('memo').value = '';
    event('START_READING', now, {responseIndex: 0, group: 'B'});
  }
  function move(step, now) {
    if (current + step < 0 || finished) return;
    const duration = now - entered;
    data.lineDwellTimes.push({lineIndex: current, duration, text: passage[current].substring(0, 50)});
    history.push(['Line visit', current, duration + ' ms', '']);
    entered = now;
    if (current + step === passage.length) {
      finished = true;
      event('END_READING', now, {duration: now - start});
    } else current += step;
  }
  function mark(kind, now) {
    marks[current] = marks[current] === kind ? null : kind;
    event('MARK_' + kind.toUpperCase(), now, {lineIndex: current, status: marks[current]});
  }
  function open(now) {
    event('MEMO_OPEN', now, {lineIndex: current, markType: marks[current]});
  }
  function save(text, now) {
    notes[current] = text;
    event('MEMO_SAVE', now, {lineIndex: current, memoLength: text.length});
  }
  function summary() {
    const totals = passage.map(() => 0);
    const path = [];
    for (const visit of data.lineDwellTimes) {
      totals[visit.lineIndex] += visit.duration;
      path.push(visit.lineIndex + 1);
    }
    if (!finished) path.push(current + 1);
    const returns = path.length - new Set(path).size;
    $('path').textContent = (path.length > 9 ? '… → ' : '') + path.slice(-9).join(' → ');
    $('insight').textContent = sample ? 'Line 3 includes time spent typing. The return to line 2 appears in the path before its second visit ends.' :
      returns + (returns === 1 ? ' repeat visit. ' : ' repeat visits. ') +
      (finished ? 'All visits are now included.' : 'Move to another line to update the chart.');
    $('bars').replaceChildren();
    totals.forEach((ms, i) => {
      const row = document.createElement('div');
      const bar = document.createElement('meter');
      bar.max = Math.max(1, ...totals);
      bar.value = ms;
      bar.setAttribute('aria-label', 'Line ' + (i+1) + ' highlight time in milliseconds');
      row.append('L' + (i+1), bar, (ms / 1000).toFixed(2) + ' s');
      $('bars').append(row);
    });
  }
  function render() {
    summary();
    rows.forEach((row, i) => {
      row.className = marks[i] || '';
      row.setAttribute('aria-current', String(!finished && current === i));
      row.textContent = (marks[i] === 'important' ? '★ ' : marks[i] ? '? ' : '') + passage[i];
      if (notes[i]) {
        const note = document.createElement('small');
        note.textContent = '↳ ' + notes[i];
        row.append(note);
      }
    });
    $('position').textContent = finished ? 'Reading complete' : 'Line ' + (current + 1) + ' / ' + passage.length;
    $('mode').textContent = sample ? 'Example trace' : 'Your trace';
    $('trace').replaceChildren();
    for (const [name, index, time, extra] of history.slice(-7).reverse()) {
      const li = document.createElement('li');
      li.textContent = 'L' + (index + 1) + '  ' + name + (extra ? ' · ' + extra : '');
      const value = document.createElement('span');
      value.textContent = time;
      li.append(value);
      $('trace').append(li);
    }
    $('json').textContent = JSON.stringify(data, null, 2);
    $('prev').disabled = !current || !form.hidden;
    $('next').disabled = !form.hidden;
    $('next').textContent = current === passage.length - 1 ? 'Finish' : 'Next ↓';
    for (const id of ['important', 'suspicious']) {
      $(id).setAttribute('aria-pressed', String(marks[current] === id));
      $(id).disabled = !form.hidden;
    }
    $('note').disabled = !marks[current] || !form.hidden;
    document.querySelector('.controls').hidden = sample || finished;
    $('reset').textContent = sample ? 'Start reading' : finished ? 'Read again' : 'Reset';
    $('sample').hidden = sample;
    $('hint').textContent = finished ? 'See your reading path and completed line visits below.' :
      sample ? 'Select Start reading to create your own trace.' :
      !form.hidden ? 'Time spent writing counts towards this visit.' :
      marks[current] ? 'Add a memo or move to another line.' : 'Mark this line to unlock a memo.';
  }
  function example() {
    const t = Date.UTC(2025,0,1);
    initialise(t, true);
    move(1, t + 1290);
    move(1, t + 3120);
    mark('suspicious', t + 4840);
    open(t + 5430);
    save('Was comprehension tested?', t + 11300);
    move(-1, t + 12040);
    render();
  }
  $('sample').onclick = example;
  $('reset').onclick = () => { initialise(Date.now()); render(); };
  for (const id of ['prev','next','important','suspicious','note']) {
    $(id).onclick = () => {
      const now = Date.now();
      if (id === 'prev' || id === 'next') move(id === 'prev' ? -1 : 1, now);
      else if (id === 'note') {
        open(now);
        form.hidden = false;
        $('memo').value = notes[current];
        $('memo').focus();
      } else mark(id, now);
      render();
    };
  }
  function closeForm() {
    form.hidden = true;
    $('memo').value = '';
    render();
    $('note').focus();
  }
  $('cancel').onclick = closeForm;
  form.onsubmit = e => {
    e.preventDefault();
    const text = $('memo').value.trim();
    if (!text) return $('memo').focus();
    save(text, Date.now());
    closeForm();
  };
  example();
})();
