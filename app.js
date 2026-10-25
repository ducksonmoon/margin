import {getDocument,GlobalWorkerOptions,TextLayer} from 'pdfjs-dist';
import {unzipSync,strFromU8} from 'fflate';
import './reader.css';
GlobalWorkerOptions.workerSrc='/pdf.worker.min.mjs';
const $=id=>document.getElementById(id), esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const demo={id:'sample',title:'The craft of readable code',kind:'sample',page:1,total:3,notes:[],words:[],pages:[`<div class="chapter-number">01 / THE HUMAN SIDE OF CODE</div><h1>Code is a conversation<br>with your future self.</h1><p class="intro">A short, original reading sample.<br>Try selecting a word, or keep a sentence that resonates.</p><p>Software is read far more often than it is written. Every name, every boundary, and every small decision leaves a clue for the next person who needs to understand it. That person is often you, six months from now.</p><p>Readable code reduces the distance between an intention and its expression. It lets a reader spend less energy decoding the mechanics and more energy thinking about the problem.</p><h2>Make the intention visible</h2><p>Consider a function that checks whether a customer can place an order. A name like <em>check</em> tells us very little. A name like <em>canPlaceOrder</em> makes a promise: this function answers a question.</p><pre>function canPlaceOrder(customer) {\n  return customer.isActive\n    && customer.balance >= 0;\n}</pre><p>The goal is not to make every line short. The goal is to make the next thought easy to follow.</p>`,`<div class="chapter-number">02 / SMALL, USEFUL BOUNDARIES</div><h1>Keep related ideas<br>close together.</h1><p>A useful abstraction hides a detail while preserving the information a reader needs. It creates a boundary around one idea.</p><p>When two pieces of code change for the same reason, keeping them together can make a system easier to maintain. When they change for different reasons, separating them can reduce accidental coupling.</p><h2>Start with the concrete</h2><p>Before introducing a general solution, write one clear example. Then write a second. The similarities will reveal which parts deserve a shared name and which differences matter.</p><pre>const subtotal = price * quantity;\nconst total = subtotal + shipping;</pre><p>These two lines make the calculation visible. A larger abstraction would only help if it gave the reader a more useful idea to think with.</p><h2>A question to carry forward</h2><p>What is one place in your code where a better name would save someone a minute of confusion?</p>`,`<div class="chapter-number">03 / LEAVE A TRAIL</div><h1>Understanding grows<br>one idea at a time.</h1><p>Technical reading is not a race through pages. Sometimes one paragraph changes the way you approach an entire system. Sometimes a page needs a second visit.</p><p>Keep a small trail of what you understood. A sentence in your own words can be more useful than a dozen highlights.</p><h2>Try a tiny experiment</h2><p>Choose one function you wrote recently. Read it as if it belonged to someone else. Rename one variable, clarify one condition, or remove one unnecessary layer.</p><p>Then explain why the change helps. That explanation turns a reading session into practical knowledge.</p><h2>You made room for an idea.</h2><p>Add your own book when you are ready. Your place, highlights, notes, and saved words will remain in this browser.</p>`]};
let db,books=[],book,pdf,renderId=0,selected=null,zoom=1,tab='notes',translationToken=0;
function toast(msg){$('toast').textContent=msg;$('toast').style.opacity=1;clearTimeout(toast.t);toast.t=setTimeout(()=>$('toast').style.opacity=0,4500)}
const request=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
async function save(b=book){try{const tx=db.transaction('books','readwrite');tx.objectStore('books').put(b);await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=()=>j(tx.error)});}catch(e){toast('Could not save. Browser storage may be full. Export your notebook.');throw e}}
function library(){ $('count').textContent=books.length;$('library').innerHTML=books.map(b=>`<button class="book ${b.id===book?.id?'selected':''}" data-id="${esc(b.id)}"><span class="cover">${b.kind==='sample'?'m':'▤'}</span><span><strong>${esc(b.title)}</strong><small>${b.kind==='sample'?'STARTER BOOK':b.kind.toUpperCase()} · ${b.page} / ${b.total}</small></span></button>`).join('');$('library').querySelectorAll('button').forEach(el=>el.onclick=()=>openBook(el.dataset.id));}
async function openBook(id){const candidate=books.find(b=>b.id===id);if(!candidate)return;try{const loaded=candidate.kind==='pdf'?await getDocument({data:new Uint8Array(candidate.data.slice(0)),cMapUrl:'/cmaps/',cMapPacked:true,standardFontDataUrl:'/standard_fonts/',wasmUrl:'/wasm/'}).promise:null;closeDrawers();closeTranslation();book=candidate;pdf=loaded;zoom=1;localStorage.setItem('margin-last',id);$('bookname').textContent=book.title;library();await render();notes();}catch(e){toast('This book could not be opened. Try an unlocked PDF or another file.');console.error(e)}}
async function render(){const rid=++renderId;closeSelection();CSS.highlights?.clear();const root=$('paper');root.className=book.kind==='pdf'?'pdf':'';root.replaceChildren();$('pagenum').value=book.page;$('pagenum').max=book.total;$('total').textContent=`/ ${book.total}`;$('prev').disabled=book.page===1;$('next').disabled=book.page===book.total;
try{if(pdf){const page=await pdf.getPage(book.page);if(rid!==renderId)return;const containerStyle=getComputedStyle($('scroller'));const width=Math.min(1100,Math.max(240,$('scroller').clientWidth-parseFloat(containerStyle.paddingLeft)-parseFloat(containerStyle.paddingRight)));const scale=width/page.getViewport({scale:1}).width*zoom;const viewport=page.getViewport({scale});root.style.width=`${viewport.width}px`;root.style.height=`${viewport.height}px`;root.style.setProperty('--scale-factor',scale);root.style.setProperty('--total-scale-factor',scale);const canvas=document.createElement('canvas'),layer=document.createElement('div');layer.className='textLayer';root.append(canvas,layer);const ratio=Math.min(devicePixelRatio||1,2);canvas.width=viewport.width*ratio;canvas.height=viewport.height*ratio;canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';const content=await page.getTextContent();if(rid!==renderId)return;await Promise.all([page.render({canvasContext:canvas.getContext('2d'),viewport,transform:[ratio,0,0,ratio,0,0]}).promise,new TextLayer({textContentSource:content,container:layer,viewport}).render()]);if(!content.items.some(i=>i.str?.trim()))toast('This page has no selectable text. Scanned PDFs need OCR before highlighting or translating.');}else{root.style.width='';root.style.height='';root.style.setProperty('--font',`${21*zoom}px`);root.innerHTML=book.pages[book.page-1];}if(rid!==renderId)return;restoreHighlights();$('scroller').scrollTop=book.scroll?.[book.page]||0;}catch(e){if(rid===renderId){root.textContent='This page could not be rendered. Try another page or reopen the book.';toast('Page rendering failed.');}console.error(e)}}
function textRoot(){return $('paper').querySelector('.textLayer')||$('paper')}
function rangeAt(start,end){let pos=0,a,b;const walker=document.createTreeWalker(textRoot(),NodeFilter.SHOW_TEXT);while(walker.nextNode()){const n=walker.currentNode,len=n.textContent.length;if(!a&&start<=pos+len)a=[n,Math.max(0,start-pos)];if(end<=pos+len){b=[n,Math.max(0,end-pos)];break}pos+=len}if(!a||!b)return null;const r=document.createRange();r.setStart(...a);r.setEnd(...b);return r}
function restoreHighlights(){if(!CSS.highlights)return;const ranges=book.notes.filter(n=>n.page===book.page).map(n=>rangeAt(n.start,n.end)).filter(Boolean);CSS.highlights.set('kept',new Highlight(...ranges))}
function selectionKey(selection) {
  return selection ? [selection.bookId, selection.page, selection.start, selection.end].join(':') : '';
}
function matchingHighlight(selection) {
  const owner = books.find(item => item.id === selection?.bookId);
  return owner?.notes.find(note => selectionKey(note) === selectionKey(selection));
}
const pendingHighlights = new Set();
function updateHighlightActions() {
  const kept = !!matchingHighlight(selected);
  const pending = pendingHighlights.has(selectionKey(selected));
  for (const id of ['highlight', 'popupHighlight']) {
    const button = $(id);
    button.textContent = kept ? '✓ Highlighted' : '● Highlight';
    button.setAttribute('aria-pressed', String(kept));
    button.title = kept ? 'Remove this highlight' : 'Keep this passage';
    button.disabled = !selected || pending;
  }
}
function closeSelection() {
  selected = null;
  $('selectionbar').hidden = true;
  closeTranslation();
}
function capture() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) { closeSelection(); return false; }
  const range = selection.getRangeAt(0), root = textRoot();
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return false;
  const prefix = document.createRange();
  prefix.selectNodeContents(root);
  prefix.setEnd(range.startContainer, range.startOffset);
  const text = range.toString();
  if (!text.trim()) { closeSelection(); return false; }
  const box = range.getBoundingClientRect();
  selected = {
    bookId: book.id, page: book.page, start: prefix.toString().length,
    end: prefix.toString().length + text.length, text: text.trim(),
    rect: { left: box.left, top: box.top, bottom: box.bottom },
  };
  updateHighlightActions();
  $('selectionbar').hidden = false;
  const bar = $('selectionbar');
  bar.style.left = Math.max(8, Math.min(innerWidth - bar.offsetWidth - 8, box.left)) + 'px';
  bar.style.top = Math.max(8, Math.min(innerHeight - bar.offsetHeight - 8, box.top - bar.offsetHeight - 8)) + 'px';
  return true;
}
$('paper').addEventListener('mouseup', () => setTimeout(capture, 0));
$('paper').addEventListener('keyup', event => {
  if (['Shift', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) capture();
});
$('paper').addEventListener('dblclick', () => setTimeout(() => { if (capture()) translate(); }, 0));
$('selectionbar').onmousedown = event => event.preventDefault();
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#translation,#selectionbar')) closeSelection();
});
async function toggleHighlight() {
  if (!selected || selected.bookId !== book.id || selected.page !== book.page) return;
  const snapshot = { ...selected }, key = selectionKey(snapshot);
  if (pendingHighlights.has(key)) return;
  const owner = book, existing = matchingHighlight(snapshot);
  const note = existing || { ...snapshot, id: crypto.randomUUID(), note: '' };
  pendingHighlights.add(key);
  if (existing) owner.notes = owner.notes.filter(item => item.id !== existing.id);
  else owner.notes.push(note);
  updateHighlightActions();
  try {
    await save(owner);
    if (book.id === owner.id) { restoreHighlights(); notes(); }
    if (selectionKey(selected) === key) getSelection().removeAllRanges();
  } catch {
    if (existing) owner.notes.push(existing);
    else owner.notes = owner.notes.filter(item => item.id !== note.id);
  } finally {
    pendingHighlights.delete(key);
    updateHighlightActions();
    if (!$('translation').hidden) positionTranslation();
  }
}
$('highlight').onclick = toggleHighlight;
$('popupHighlight').onclick = toggleHighlight;
const translations=new Map();
function closeTranslation(){translationToken++;$('translation').hidden=true;}
function positionTranslation(){const popup=$('translation'),rect=selected?.rect||{left:innerWidth/2,top:100,bottom:120};const height=popup.getBoundingClientRect().height;popup.style.left=Math.max(12,Math.min(innerWidth-popup.offsetWidth-12,rect.left))+'px';const below=rect.bottom+12;popup.style.top=Math.max(12,Math.min(innerHeight-height-12,below+height<innerHeight-12?below:rect.top-height-12))+'px';}
function translationMessage(message){$('translationResult').innerHTML='<div class="message">'+esc(message)+'</div>';positionTranslation()}
async function translate() {
  if (!selected) return;
  const snapshot = { ...selected }, token = ++translationToken;
  const source = $('source').value, target = $('target').value;
  $('selectionbar').hidden = true;
  $('lookupWord').textContent = snapshot.text;
  $('translation').hidden = false;
  $('saveWord').hidden = true;
  updateHighlightActions();
  if (new TextEncoder().encode(snapshot.text).length > 500) {
    translationMessage('Select a shorter phrase to translate. You can still highlight this passage.');
    return;
  }
  if (source === target) {
    translationMessage('Choose different languages below. You can still highlight this passage.');
    return;
  }
  translationMessage('Translating…');
  try {
    const key = source + '|' + target + '|' + snapshot.text;
    let meaning = translations.get(key);
    if (!meaning) {
      const response = await fetch('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(snapshot.text) + '&langpair=' + source + '|' + target, { signal: AbortSignal.timeout(15000) });
      const data = await response.json();
      if (!response.ok || Number(data.responseStatus) !== 200 || !data.responseData?.translatedText) throw Error('Translation unavailable');
      meaning = new DOMParser().parseFromString(data.responseData.translatedText, 'text/html').documentElement.textContent;
      if (!/\p{L}/u.test(meaning)) throw Error('No usable translation');
      translations.set(key, meaning);
    }
    if (token !== translationToken) return;
    const value = document.createElement('div');
    value.dir = ['fa', 'ar'].includes(target) ? 'rtl' : 'ltr';
    value.lang = target;
    value.textContent = meaning;
    $('translationResult').replaceChildren(value);
    const owner = books.find(item => item.id === snapshot.bookId), button = $('saveWord');
    const alreadySaved = owner.words.some(word => word.text === snapshot.text && word.target === target);
    button.hidden = false;
    button.textContent = alreadySaved ? '✓ Word saved' : '＋ Save word';
    button.disabled = alreadySaved;
    button.onclick = async () => {
      const word = { id: crypto.randomUUID(), text: snapshot.text, meaning, target, page: snapshot.page };
      button.disabled = true;
      owner.words.push(word);
      try {
        await save(owner);
        if (book.id === owner.id) notes();
        if (token === translationToken) button.textContent = '✓ Word saved';
      } catch {
        owner.words = owner.words.filter(item => item.id !== word.id);
        if (token === translationToken) button.disabled = false;
      }
    };
    positionTranslation();
  } catch {
    if (token === translationToken) translationMessage('Translation unavailable. Try again later. Highlighting still works.');
  }
}
$('translate').onclick=translate;$('closeTranslation').onclick=closeTranslation;$('translation').querySelector('details').ontoggle=positionTranslation;
for(const id of ['source','target']){const saved=localStorage.getItem('margin-'+id);if(saved&&[...$(id).options].some(o=>o.value===saved))$(id).value=saved;$(id).onchange=()=>{localStorage.setItem('margin-'+id,$(id).value);translate()}}
function notes(){ $('notecount').textContent=book.notes.length;$('notesTab').classList.toggle('active',tab==='notes');$('wordsTab').classList.toggle('active',tab==='words');const items=book[tab];$('notes').innerHTML=items.length?items.map(n=>`<div class="note"><blockquote>${esc(n.text)}</blockquote>${tab==='words'?`<p dir="auto">${esc(n.meaning)}</p>`:`<textarea aria-label="Your thought about this highlight" placeholder="In your own words…" data-note="${n.id}">${esc(n.note||'')}</textarea>`}<button data-jump="${n.page}">Page ${n.page} ↗</button><button data-delete="${n.id}" aria-label="Remove saved ${tab==='notes'?'highlight':'word'}">Remove</button></div>`).join(''):`<p class="empty">${tab==='notes'?'Select text to highlight it.':'Double-click a word to translate and save it.'}</p>`;$('notes').querySelectorAll('[data-jump]').forEach(el=>el.onclick=()=>{closeDrawers();go(Number(el.dataset.jump))});$('notes').querySelectorAll('[data-delete]').forEach(el=>el.onclick=async()=>{book[tab]=book[tab].filter(n=>n.id!==el.dataset.delete);await save();notes();restoreHighlights();updateHighlightActions()});$('notes').querySelectorAll('textarea').forEach(el=>el.onchange=async()=>{book.notes.find(n=>n.id===el.dataset.note).note=el.value;await save()});}
$('notesTab').onclick=()=>{tab='notes';notes()};$('wordsTab').onclick=()=>{tab='words';notes()};
async function go(page){closeTranslation();if(!Number.isFinite(page)||page<1||page>book.total){$('pagenum').value=book.page;return}book.page=Math.floor(page);await save();library();await render()}
$('prev').onclick=()=>go(book.page-1);$('next').onclick=()=>go(book.page+1);$('pagenum').onchange=e=>go(Number(e.target.value));$('larger').onclick=()=>{zoom=Math.min(2,zoom+.1);render()};$('smaller').onclick=()=>{zoom=Math.max(.7,zoom-.1);render()};function setFocus(on){closeSelection();closeDrawers();document.body.classList.toggle('focus',on);$('exitFocus').hidden=!on;}
$('focus').onclick=()=>setFocus(true);$('exitFocus').onclick=()=>setFocus(false);
function closeDrawers(){$('libraryPanel').hidden=true;$('notesPanel').hidden=true;$('scrim').hidden=true;$('libraryToggle').setAttribute('aria-expanded','false');$('notesToggle').setAttribute('aria-expanded','false')}
function openDrawer(id,button){closeTranslation();closeDrawers();$(id).hidden=false;$('scrim').hidden=false;$(button).setAttribute('aria-expanded','true');$(id).querySelector('button').focus()}
$('libraryToggle').onclick=()=>openDrawer('libraryPanel','libraryToggle');$('notesToggle').onclick=()=>openDrawer('notesPanel','notesToggle');$('closeLibrary').onclick=()=>{closeDrawers();$('libraryToggle').focus()};$('closeNotes').onclick=()=>{closeDrawers();$('notesToggle').focus()};$('scrim').onclick=closeDrawers;
document.onkeydown=e=>{if(e.key==='Escape'){if(!$('translation').hidden||!$('selectionbar').hidden){closeSelection();return}if(!$('scrim').hidden){closeDrawers();return}$('selectionbar').hidden=true;setFocus(false);return}if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.ctrlKey||e.metaKey||e.altKey||(e.shiftKey&&e.key.startsWith('Arrow')))return;if(e.key==='f'||e.key==='F')setFocus(!document.body.classList.contains('focus'));if(e.key==='ArrowRight')go(book.page+1);if(e.key==='ArrowLeft')go(book.page-1)};
let resizeTimer;window.addEventListener('resize',()=>{closeTranslation();clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(book)render()},180)});
let scrollTimer;$('scroller').onscroll=()=>{closeSelection();const owner=book,page=book.page,top=$('scroller').scrollTop;clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{owner.scroll||={};owner.scroll[page]=top;save(owner)},300)};
$('theme').onclick=()=>{document.body.classList.toggle('night');localStorage.setItem('margin-theme',document.body.classList.contains('night')?'night':'paper');$('theme').querySelector('span').textContent=document.body.classList.contains('night')?'Night':'Paper'};
if(localStorage.getItem('margin-theme')==='night')$('theme').click();
function download(name,text){const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}$('export').onclick=()=>download('margin-notebook.md',`# ${book.title}\n\n## Highlights\n\n${book.notes.map(n=>`> ${n.text}\n\nPage ${n.page}\n\n${n.note||''}`).join('\n\n---\n\n')}\n\n## Saved words\n\n${book.words.map(w=>`- ${w.text}: ${w.meaning} (page ${w.page})`).join('\n')}`);
function epubPages(data){const files=unzipSync(new Uint8Array(data)),xml=path=>{if(!files[path])throw Error('Missing EPUB content');return new DOMParser().parseFromString(strFromU8(files[path]),'application/xml')};const container=xml('META-INF/container.xml'),opfPath=container.getElementsByTagName('rootfile')[0]?.getAttribute('full-path');const opf=xml(opfPath),base=opfPath.slice(0,opfPath.lastIndexOf('/')+1),manifest=new Map([...opf.getElementsByTagName('item')].map(el=>[el.getAttribute('id'),el.getAttribute('href')]));const pages=[];for(const item of opf.getElementsByTagName('itemref')){const href=manifest.get(item.getAttribute('idref'));if(!href)continue;const path=decodeURIComponent(new URL(base+href,'https://epub.local/').pathname.slice(1));if(!files[path])continue;const doc=new DOMParser().parseFromString(strFromU8(files[path]),'text/html');doc.querySelectorAll('script,style,nav').forEach(e=>e.remove());const blocks=[...doc.body.querySelectorAll('h1,h2,h3,p,pre,li,blockquote')].filter(e=>!e.parentElement.closest('pre,li,blockquote'));const content=blocks.map(el=>{const tag=['H1','H2','H3','PRE','BLOCKQUOTE'].includes(el.tagName)?el.tagName.toLowerCase():'p';return `<${tag}>${esc(el.textContent)}</${tag}>`}).join('');if(content.trim())pages.push(content)}if(!pages.length)throw Error('No readable EPUB chapters');return pages}
$('import').onclick=()=>$('file').click();$('file').onchange=async e=>{const file=e.target.files[0];if(!file)return;const kind=file.name.split('.').pop().toLowerCase();if(!['pdf','epub','txt','md'].includes(kind)){toast('Choose a PDF, EPUB, text, or Markdown file.');return}if(file.size>100*1024*1024){toast('Please choose a book smaller than 100 MB.');return}$('import').disabled=true;$('import').textContent='Opening your book…';try{const data=await file.arrayBuffer(),b={id:crypto.randomUUID(),title:file.name.replace(/\.[^.]+$/,''),kind,page:1,notes:[],words:[]};if(kind==='pdf'){const loading=getDocument({data:new Uint8Array(data.slice(0))});const doc=await loading.promise;b.total=doc.numPages;b.data=data;await loading.destroy()}else{b.pages=kind==='epub'?epubPages(data):new TextDecoder().decode(data).split(/\n\s*\n/).reduce((pages,part)=>{if(!pages.length||pages[pages.length-1].length>5500)pages.push('');pages[pages.length-1]+=`<p>${esc(part).replace(/\n/g,'<br>')}</p>`;return pages},[]);if(!b.pages.length)throw Error('Empty book');b.total=b.pages.length}await save(b);books.push(b);await openBook(b.id);toast(kind==='epub'?'EPUB imported in text mode. Images and complex layouts are not included.':'Your book is ready. Your place will be saved.');}catch(err){console.error(err);toast('Could not import this book. Use an unlocked PDF, unprotected EPUB, or text file.')}finally{$('import').disabled=false;$('import').textContent='＋ Add a book';e.target.value=''}};
async function init(){try{const req=indexedDB.open('margin-library',1);req.onupgradeneeded=()=>req.result.createObjectStore('books',{keyPath:'id'});db=await request(req);books=await request(db.transaction('books').objectStore('books').getAll());if(!books.some(b=>b.id==='sample')){books.unshift(demo);await save(demo)}await openBook(books.some(b=>b.id===localStorage.getItem('margin-last'))?localStorage.getItem('margin-last'):'sample');}catch(e){$('paper').textContent='Browser storage is unavailable. Enable site storage and reload to use your reading library.';console.error(e)}}init();

