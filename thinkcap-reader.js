(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const sample = `How can a school help students read more critically?

One school recently tried an app that highlights key sentences in science articles. Students finished an article in eight minutes on average, compared with twelve minutes the week before. They also told their teacher the highlighted version felt easier to follow.

The class clearly understood the material better. The school should therefore use automatic highlighting in every subject, including history and literature.

A few students said they went back to read the paragraphs around a highlighted claim. Others jumped straight to the next highlight. The teacher collected completion times and comments, but did not test what students remembered.`;
  const paper = $('paper');
  let state, rows, saved;
  // Adapted from ThinkCAP extension content.js. DOM overlays and Chrome
  // storage are replaced by inline line controls and a local session.
  function logExperimentEvent(type, details = {}) {
    if (!state.studyMode || !state.stats.startTime) return;
    state.eventLog.push({
      type,
      timestamp: Date.now(),
      msSinceStart: Date.now() - state.stats.startTime,
      ...details
    });
  }
  function splitIntoVisualLines(blockEl) {
    const text = blockEl.textContent;
    if (!text || !text.trim()) return [];

    // Collect all text nodes
    const textNodes = [];
    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (n.textContent.trim().length > 0) {
        // Skip text nodes whose parent is explicitly hidden
        const parentStyle = window.getComputedStyle(n.parentElement);
        if (parentStyle.display !== 'none' && parentStyle.visibility !== 'hidden' && parseFloat(parentStyle.opacity) > 0.05) {
          textNodes.push(n);
        }
      }
    }

    if (textNodes.length === 0) {
      const rect = blockEl.getBoundingClientRect();
      return [{ rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height }, text: text.trim() }];
    }

    // Measure each character's Y position to detect line breaks
    const lines = [];
    let currentLine = { text: '', top: null, left: Infinity, right: -Infinity, bottom: 0, startIndex: 0, startNode: null, startIndexInNode: 0 };
    const range = document.createRange();
    let textOffset = 0;

    for (const tNode of textNodes) {
      for (let i = 0; i < tNode.textContent.length; i++) {
        range.setStart(tNode, i);
        range.setEnd(tNode, i + 1);
        const rects = range.getClientRects();
        textOffset++;

        if (rects.length === 0) continue;
        const r = rects[0];

        // New line detected by Y position jump
        if (currentLine.top !== null && Math.abs(r.top - (currentLine.top + currentLine.bottom) / 2) > r.height * 0.6) {
          if (currentLine.text.trim()) {
            const finalRange = document.createRange();
            finalRange.setStart(currentLine.startNode, currentLine.startIndexInNode);
            finalRange.setEnd(tNode, i);

            lines.push({
              range: finalRange,
              rect: {
                top: Math.round(currentLine.top),
                left: Math.round(currentLine.left),
                width: Math.round(currentLine.right - currentLine.left),
                height: Math.round(currentLine.bottom - currentLine.top),
              },
              text: currentLine.text.trim(),
              startIndex: currentLine.startIndex,
              endIndex: textOffset - 1
            });
          }
          currentLine = {
            text: '',
            top: r.top,
            left: r.left,
            right: r.right,
            bottom: r.bottom,
            startIndex: textOffset - 1,
            startNode: tNode,
            startIndexInNode: i
          };
        }

        if (currentLine.top === null) {
          currentLine.top = r.top;
          currentLine.bottom = r.bottom;
          currentLine.startNode = tNode;
          currentLine.startIndexInNode = i;
        }
        currentLine.text += tNode.textContent[i];
        currentLine.left = Math.min(currentLine.left, r.left);
        currentLine.right = Math.max(currentLine.right, r.right);
        currentLine.top = Math.min(currentLine.top, r.top);
        currentLine.bottom = Math.max(currentLine.bottom, r.bottom);
      }
    }

    if (currentLine.text.trim()) {
      const finalRange = document.createRange();
      finalRange.setStart(currentLine.startNode, currentLine.startIndexInNode);
      const lastNode = textNodes[textNodes.length - 1];
      finalRange.setEnd(lastNode, lastNode.textContent.length);

      lines.push({
        range: finalRange,
        rect: {
          top: Math.round(currentLine.top),
          left: Math.round(currentLine.left),
          width: Math.round(currentLine.right - currentLine.left),
          height: Math.round(currentLine.bottom - currentLine.top),
        },
        text: currentLine.text.trim(),
        startIndex: currentLine.startIndex,
        endIndex: textOffset
      });
    }

    // Fallback if splitting failed
    if (lines.length === 0) {
      const rect = blockEl.getBoundingClientRect();
      lines.push({
        rect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        text: text.trim(),
        startIndex: 0,
        endIndex: text.length
      });
    }

    // Final filter: remove ghost/invisible lines
    return lines.filter(l => l.rect.width > 0 && l.rect.height > 0 && l.text.length > 0);
  }
  function recordDwellTime() {
    if (state.lineEnteredAt && state.lines[state.currentLineIndex]) {
      state.lineDwellTimes.push({
        lineIndex: state.currentLineIndex,
        duration: Date.now() - state.lineEnteredAt,
        text: state.lines[state.currentLineIndex].text.substring(0, 50)
      });
      state.focusCompletionRates.push({
        lineIndex: state.currentLineIndex,
        completion: state.focusProgress
      });
    }
    state.lineEnteredAt = Date.now();
  }

  function moveRight() {
    if (!state.active || state.memoOpen) return;
    // Apply user speed preference
    state.focusProgress = Math.min(1, state.focusProgress + (0.25 * state.prefSpeed));
    updateFocusPosition();
  }

  function moveLeft() {
    if (!state.active || state.memoOpen) return;
    // ← 한 번 누르기 = 다음 줄로 이동
    advanceToNextLine();
  }

  function moveToPrevLine() {
    if (!state.active || state.memoOpen) return;
    if (state.currentLineIndex > 0) {
      recordDwellTime();
      state.currentLineIndex--;
      state.focusProgress = 0;
      ensureLineVisible(state.currentLineIndex);
      updateFocusPosition();
    }
  }

  function advanceToNextLine() {
    recordDwellTime();
    if (state.currentLineIndex < state.lines.length - 1) {
      state.stats.linesRead++;
      state.currentLineIndex++;
      state.focusProgress = 0;
      ensureLineVisible(state.currentLineIndex);
      updateFocusPosition();
    } else {
      // Last line — reading complete
      state.stats.linesRead++;
      endReadingMode();
    }
  }

  function markImportant() {
    if (!state.active || state.memoOpen) return;
    const line = state.lines[state.currentLineIndex];
    if (!line) return;

    if (line.marked === 'important') {
      line.marked = null;

      state.stats.markImportant--;

    } else {
      if (line.marked === 'suspicious') {

        state.stats.markSuspicious--;
      }
      line.marked = 'important';

      state.stats.markImportant++;

    }
    updateFocusPosition();
    logExperimentEvent('MARK_IMPORTANT', { lineIndex: state.currentLineIndex, status: line.marked });

  }

  function markSuspicious() {
    if (!state.active || state.memoOpen) return;
    const line = state.lines[state.currentLineIndex];
    if (!line) return;

    if (line.marked === 'suspicious') {
      line.marked = null;

      state.stats.markSuspicious--;

    } else {
      if (line.marked === 'important') {

        state.stats.markImportant--;
      }
      line.marked = 'suspicious';

      state.stats.markSuspicious++;

    }
    updateFocusPosition();
    logExperimentEvent('MARK_SUSPICIOUS', { lineIndex: state.currentLineIndex, status: line.marked });

  }

  function screen(id) {
    for (const el of document.querySelectorAll('main > section')) el.hidden = el.id !== id;
    window.scrollTo(0,0);
  }
  function node(tag, text) {
    const n = document.createElement(tag);
    n.textContent = text;
    return n;
  }
  function size() {
    const count = $('source').value.length;
    $('size').textContent = count.toLocaleString() + ' / 20,000';
    $('start').disabled = !$('source').value.trim() || count > 20000;
  }
  function start() {
    screen('reader');
    const blocks = $('source').value.split(/\r?\n/).filter(t=>t.trim()).map(t=>{
      const block = node('div',t);
      block.className='line';
      return block;
    });
    paper.replaceChildren(...blocks);
    const lines = blocks.flatMap(block => splitIntoVisualLines(block).map(l=>({text:l.text,marked:null,memo:''})));
    if (!lines.length) { screen('setup'); return; }
    rows = lines.map((line,i)=>{
      const row = node('button',line.text);
      row.className='line';
      row.dataset.index=String(i+1);
      row.tabIndex=-1;
      row.onclick=()=>jump(i);
      return row;
    });
    paper.replaceChildren(...rows);
    const now=Date.now();
    state={lines,active:true,studyMode:true,stats:{startTime:now,markImportant:0,markSuspicious:0,linesRead:0},
      currentLineIndex:0,focusProgress:0,prefSpeed:1,lineEnteredAt:now,lineDwellTimes:[],focusCompletionRates:[],eventLog:[]};
    logExperimentEvent('START_READING',{responseIndex:0});
    $('progress').max=lines.length;
    paper.scrollTop=0;
    updateFocusPosition();
    focusPaper();
  }
  function focusPaper(){paper.focus({preventScroll:true})}
  function ensureLineVisible(i) {
    const row=rows[i], r=row.getBoundingClientRect(), box=paper.getBoundingClientRect();
    if(r.top<box.top+6 || r.bottom>box.bottom-6) paper.scrollTop+=r.top-box.top-box.height/3;
  }
  function jump(i) {
    if (i!==state.currentLineIndex) {
      recordDwellTime();
      state.currentLineIndex=i;
      state.focusProgress=0;
      updateFocusPosition();
    }
    ensureLineVisible(i);
    focusPaper();
  }
  function updateFocusPosition() {
    const i=state.currentLineIndex, line=state.lines[i], row=rows[i];
    paper.querySelector('[aria-current=true]')?.removeAttribute('aria-current');
    row.setAttribute('aria-current','true');
    row.style.setProperty('--pos',state.focusProgress*100+'%');
    row.className='line '+(line.marked||'');
    row.dataset.index=(line.marked==='important'?'★':line.marked?'?':'')+(i+1)+(line.memo?'•':'');
    row.setAttribute('aria-label','Line '+(i+1)+' '+(line.marked||'')+' '+line.text);
    $('position').textContent='Line '+(i+1)+' / '+rows.length;
    $('progress').value=i+1;
    $('previous').disabled=i===0;
    $('next').textContent=i===rows.length-1?'Finish →':'Next line';
    $('important').setAttribute('aria-pressed',String(line.marked==='important'));
    $('question').setAttribute('aria-pressed',String(line.marked==='suspicious'));
    $('memo').disabled=!line.marked&&!line.memo;
    $('memo').textContent=line.memo?'Edit memo':'+ Memo';
    $('hint').textContent=line.memo?'Memo: '+line.memo:line.marked?'Add a memo, or select the same mark to remove it.':'Tap any line to revisit it. Mark a line to add a memo.';
  }
  function openMemo() {
    const line=state.lines[state.currentLineIndex];
    if(!line.marked&&!line.memo) return;
    state.memoOpen=true;
    $('quote').textContent=line.text;
    $('note').value=line.memo;
    logExperimentEvent('MEMO_OPEN',{lineIndex:state.currentLineIndex,markType:line.marked});
    $('editor').showModal();
    $('note').focus();
  }
  $('editor').querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const text=$('note').value.trim();
    state.lines[state.currentLineIndex].memo=text;
    logExperimentEvent(text?'MEMO_SAVE':'MEMO_CLEAR',{lineIndex:state.currentLineIndex,memoLength:text.length});
    $('editor').close();
  };
  $('cancel').onclick=()=>$('editor').close();
  $('editor').onclose=()=>{
    state.memoOpen=false;
    $('note').value='';
    $('quote').textContent='';
    updateFocusPosition();
    focusPaper();
  };
  function endReadingMode(){
    state.active=false;
    const duration=Date.now()-state.stats.startTime;
    logExperimentEvent('END_READING',{duration});
    const times=state.lines.map(()=>0), path=[];
    for(const v of state.lineDwellTimes){times[v.lineIndex]+=v.duration;path.push(v.lineIndex+1)}
    saved={duration,lines:rows.length,markImportant:state.stats.markImportant,markSuspicious:state.stats.markSuspicious,
      memos:state.lines.flatMap((l,i)=>l.memo?[{lineIndex:i,text:l.text.slice(0,100),memo:l.memo,type:l.marked}]:[]),
      lineDwellTimes:state.lineDwellTimes,focusCompletionRates:state.focusCompletionRates,eventLog:state.eventLog};
    const visited=new Set(path);
    const metrics=[[visited.size,'Lines visited'],[path.length-visited.size,'Revisits'],[saved.markImportant,'Important'],[saved.markSuspicious,'Questioned']];
    $('metrics').replaceChildren(...metrics.map(([value,label])=>{
      const card=node('span',label);card.prepend(node('b',value));return card;
    }));
    $('notes').replaceChildren();
    const peak=Math.max(1,...times);
    const heat=document.createDocumentFragment();
    state.lines.forEach((line,i)=>{
      if(line.marked||line.memo){
        const item=document.createElement('article');
        item.className=line.marked||'';
        item.append(node('strong','Line '+(i+1)+' · '+(line.marked==='important'?'Important':line.marked?'Question':'Memo')),node('p',line.text));
        if(line.memo)item.append(node('small',line.memo));
        $('notes').append(item);
      }
      const bar=node('span',line.text);
      bar.style.setProperty('--pct',times[i]/peak*100+'%');
      const row=document.createElement('div');
      row.append('L'+(i+1),bar,visited.has(i+1)?(times[i]/1000).toFixed(2)+' s':'—');
      heat.append(row);
    });
    $('heat').replaceChildren(heat);
    if(!$('notes').childElementCount)$('notes').textContent='No marks or notes this time.';
    $('route').textContent=path.join(' → ');
    $('json').textContent=JSON.stringify(saved,null,2);
    screen('results');
    $('results').querySelector('h1').focus();
  }
  function reset(clear){
    rows=state=saved=null;
    for(const el of [paper,$('metrics'),$('notes'),$('heat'),$('route'),$('json'),$('hint')])el.replaceChildren();
    if(clear)$('source').value='';
    $('results').querySelector('details').open=false;
    screen('setup');size();
  }
  $('download').onclick=()=>{
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([$('json').textContent],{type:'application/json'}));
    link.download='ThinkCAP-session.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),2000);
  };
  $('again').onclick=()=>reset(false);
  $('erase').onclick=()=>reset(true);
  $('help').onclick=()=>$('keys').showModal();
  $('close').onclick=()=>$('keys').close();
  $('keys').onclose=()=>{if(state?.active)focusPaper()};
  $('example').onclick=()=>{$('source').value=sample;size()};
  $('clear').onclick=()=>{$('source').value='';size();$('source').focus()};
  $('source').oninput=size;
  $('start').onclick=start;
  const commands={previous:moveToPrevLine,next:moveLeft,beam:moveRight,important:markImportant,question:markSuspicious,memo:openMemo,
    finish:()=>{recordDwellTime();endReadingMode()}};
  for(const [id,fn] of Object.entries(commands)){
    $(id).onclick=()=>{
      if(!state.active||state.memoOpen)return;
      fn();
      if(state.active&&!state.memoOpen){ensureLineVisible(state.currentLineIndex);focusPaper()}
    };
  }
  paper.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
    const id={ArrowUp:'previous',ArrowLeft:'next',ArrowRight:'beam',' ':'important',ArrowDown:'question',Enter:'memo'}[e.key];
    if(id){e.preventDefault();if(!e.repeat||id==='beam')$(id).click()}
  };
  $('example').click();
})();
