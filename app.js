/************************************************************
 * Habla con Lucía - app.js（あなたの線画テイスト版）
 * - あなたの画像 lucia_base.png をそのまま表示
 * - しゃべる度に「いたずら演出」（くいっと傾く＋頬キラッ）
 * - 音声レベルメータ／ライブ文字起こし／言語切替／confidence
 * - キーワード・チップ点灯、スコア、コンボ、称賛オーバーレイ
 ************************************************************/

/* ===== DOM ===== */
const $ = (id)=>document.getElementById(id);
const startBtn=$('startBtn'), stopBtn=$('stopBtn'), voiceSelect=$('voiceSelect'), autoMode=$('autoMode');
const luciaText=$('lucia-text'), logList=$('logList'), topicsEl=$('topics');
const levelCanvas=$('levelCanvas'), micDot=$('micDot'), sttLangSel=$('sttLang');
const interimBox=$('interimText'), finalBox=$('finalText'), confidenceBadge=$('confidenceBadge');
const chipsEl=$('keywordChips'), scoreBadge=$('scoreBadge'), comboBar=$('comboBar'), praiseOverlay=$('praiseOverlay');
const avatar=$('luciaAvatar'), avatarImg=$('lucia-face');

/* ===== 文字正規化（スペイン語） ===== */
function normalizeEs(str){
  return (str||'').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replace(/[¡!¿?.,;:]/g,' ')
    .replace(/\s+/g,' ').trim();
}

/* ===== TTS ===== */
const synth=window.speechSynthesis; let voices=[];
function populateVoices(){
  if(!voiceSelect) return;
  voices=synth.getVoices().filter(v=>v.lang&&v.lang.startsWith('es'));
  voiceSelect.innerHTML='';
  voices.forEach((v,i)=>{
    const opt=document.createElement('option'); opt.value=i; opt.textContent=`${v.name} (${v.lang})`; voiceSelect.appendChild(opt);
  });
  const prefer=voices.findIndex(v=>/child|kids|es-ES|es-MX/i.test(v.name+v.lang));
  if(prefer>=0) voiceSelect.value=prefer;
}
populateVoices();
if(speechSynthesis.onvoiceschanged!==undefined){ speechSynthesis.onvoiceschanged=populateVoices; }

function speak(text){
  if(!text) return;
  const u=new SpeechSynthesisUtterance(text);
  const v=(voiceSelect&&voices[voiceSelect.value])||voices[0];
  if(v) u.voice=v; u.lang=(v&&v.lang)||'es-ES'; u.rate=1.05;
  synth.cancel(); synth.speak(u);
}

/* ===== ログ ===== */
function log(role,text){
  if(!logList) return;
  const li=document.createElement('li'); li.textContent=`${role==='L'?'Lucía':'Tú'}: ${text}`; logList.prepend(li);
}

/* ===== トピック ===== */
const topics=[
  {id:'greetings',label:'挨拶',prompts:[
    "¡Hola! Me llamo Lucía. ¿Cómo te llamas?",
    "Mucho gusto. ¿De dónde eres?",
    "¿Cómo estás hoy? (usa al menos dos frases)"
  ],keywords:["hola","me llamo","mucho gusto","de dónde","estoy","soy de"]},
  {id:'age',label:'年齢',prompts:[
    "¿Cuántos años tienes?",
    "¿Cuándo es tu cumpleaños?",
    "Di tu edad y el cumpleaños en dos frases."
  ],keywords:["años","cumpleaños","tengo"]},
  {id:'family',label:'家族',prompts:[
    "Cuéntame sobre tu familia.",
    "¿Tienes hermanos o hermanas?",
    "Describe a tu familia en tres frases."
  ],keywords:["familia","hermano","hermana","padre","madre"]},
  {id:'likes',label:'好きなもの',prompts:[
    "¿Qué te gusta hacer?",
    "¿Cuál es tu comida favorita y por qué?",
    "Dime dos cosas que te gustan y una que no te gusta."
  ],keywords:["me gusta","no me gusta","favorita"]},
  {id:'school',label:'学校',prompts:[
    "Háblame de tu escuela.",
    "¿Cuál es tu asignatura favorita?",
    "Describe tu día en la escuela en dos o tres frases."
  ],keywords:["escuela","colegio","asignatura","profesor","clase"]}
];

let state=JSON.parse(localStorage.getItem('lucia_state_v1')||'null')||{
  topicIndex:0, promptIndex:0, streak:0, mistakes:{}, score:0
};
function save(){ localStorage.setItem('lucia_state_v1',JSON.stringify(state)); }

function renderTopics(){
  if(!topicsEl) return;
  topicsEl.innerHTML='';
  topics.forEach((t,i)=>{
    const tag=document.createElement('span');
    tag.className='topic'+(i<state.topicIndex?' done':'');
    tag.textContent=(i<state.topicIndex?'✅ ':'')+t.label;
    topicsEl.appendChild(tag);
  });
}
renderTopics();
function currentPrompt(){ const t=topics[state.topicIndex]; return t.prompts[state.promptIndex]; }

/* ===== いたずら演出（しゃべるたび） ===== */
function mischievousWiggle(){
  if(!avatar) return;
  avatar.classList.remove('mischief'); void avatar.offsetWidth; // reflow
  avatar.classList.add('mischief');

  // 頬のキラッ（左右どちらか）
  const s=document.createElement('div');
  s.className='sparkle';
  s.textContent = Math.random()>0.5 ? '✨' : '⭐';
  s.style.left = (Math.random()>0.5 ? '30%' : '70%');
  s.style.top  = '35%';
  avatar.appendChild(s);
  setTimeout(()=>s.remove(), 900);
}

/* ===== Gamify：キーワード・チップ／スコア ===== */
let sessionHits=new Set();  // このプロンプト中に点灯済み
let combo=0;

const chipsRender=()=>{
  if(!chipsEl) return;
  chipsEl.innerHTML='';
  const t=topics[state.topicIndex];
  const uniq=[...new Set(t.keywords||[])];
  uniq.forEach(kw=>{
    const span=document.createElement('span');
    span.className='chip'+(sessionHits.has(normalizeEs(kw))?' hit':'');
    span.textContent=kw; span.dataset.kw=normalizeEs(kw); chipsEl.appendChild(span);
  });
};

function updateChipsWith(finalText, conf=0){
  const t=topics[state.topicIndex]; if(!t||!t.keywords) return;
  const norm=normalizeEs(finalText);
  const newly=[];
  t.keywords.forEach(kw=>{
    const key=normalizeEs(kw);
    if(norm.includes(key) && !sessionHits.has(key)){
      sessionHits.add(key); newly.push(key);
      const chip=[...chipsEl.querySelectorAll('.chip')].find(c=>c.dataset.kw===key);
      if(chip){ chip.classList.add('hit'); }
    }
  });

  if(newly.length>0){
    combo = Math.min(combo+1, 10);
    const gain = newly.length*100 + Math.floor((conf||0)*50) + (combo-1)*10;
    state.score += gain;
    if(scoreBadge) scoreBadge.textContent=`★ ${state.score}`;
    if(comboBar) comboBar.style.width = `${10+combo*9}%`;
    showPraise(newly, conf);
    save();
  } else {
    combo = Math.max(0, combo-1);
    if(comboBar) comboBar.style.width = `${10+combo*9}%`;
  }
}

function showPraise(newly=[], conf=0){
  const lvl = newly.length>=2 && conf>=0.6 ? 'excellent'
            : newly.length>=1 && conf>=0.5 ? 'great' : 'good';
  const messages={ excellent:'¡EXCELENTE! ✨', great:'¡Genial! ⭐', good:'¡Bien! ✅' };
  if(!praiseOverlay) return;
  praiseOverlay.innerHTML = `<div class="msg">${messages[lvl]}</div>`;
  praiseOverlay.classList.add('show');
  // 画面コンフェッティ
  for(let i=0;i<16;i++){
    const e=document.createElement('div');
    e.className='confetti'; e.textContent=['🎉','✨','🌟','💫','🎊','✅'][Math.floor(Math.random()*6)];
    e.style.left=Math.random()*96+2+'vw'; e.style.top='-5vh'; e.style.animationDuration=(0.9+Math.random()*0.6)+'s';
    document.body.appendChild(e); setTimeout(()=>e.remove(),1500);
  }
  setTimeout(()=>praiseOverlay.classList.remove('show'), 900);

  // ルシア側のいたずら演出も
  mischievousWiggle();
}

function onPromptChanged(){ sessionHits.clear(); combo=0; if(comboBar) comboBar.style.width='10%'; chipsRender(); }

/* ===== Lucíaのセリフ／遷移 ===== */
function sayAsLucia(text){ if(luciaText) luciaText.textContent=text; speak(text); log('L',text); mischievousWiggle(); }

function nextPrompt(success){
  const t=topics[state.topicIndex];
  if(success){
    state.streak++; state.promptIndex++;
    if(state.promptIndex>=t.prompts.length){
      state.promptIndex=0; state.topicIndex=Math.min(state.topicIndex+1, topics.length-1);
      state.streak=0; renderTopics(); sayAsLucia(`¡Bien! Ahora vamos a otro tema: ${topics[state.topicIndex].label}.`);
      save(); setTimeout(()=>{ sayAsLucia(currentPrompt()); onPromptChanged(); },1200); return;
    }
    save(); setTimeout(()=>{ sayAsLucia(currentPrompt()); onPromptChanged(); },800);
  } else {
    sayAsLucia(generateHint());
  }
}

function generateHint(){
  const p=currentPrompt();
  if(/cómo te llamas/i.test(p)) return "Puedes decir: «Me llamo ____». ¡Dilo en voz alta!";
  if(/cuántos años/i.test(p)) return "Di: «Tengo ____ años».";
  if(/familia/i.test(p)) return "Usa: «En mi familia hay…», «Mi madre…», «Mi padre…».";
  if(/gusta/i.test(p)) return "Di: «Me gusta ____ porque ____». Dos frases, por favor.";
  return "Te escucho, pero dame una frase más larga o usa las palabras clave del tema.";
}

/* ===== 評価（やさしめ＋自己紹介救済） ===== */
function evaluateAnswer(text){
  const t=topics[state.topicIndex], prompt=currentPrompt();
  const lowerRaw=(text||'').toLowerCase();
  const lower=normalizeEs(text);
  const tokens=lower.split(/\s+/).filter(Boolean);
  const sentenceCount=(lowerRaw.match(/[.!?]/g)||[]).length;

  // 自己紹介（どの質問でもOK扱い）
  const namePatterns=[
    /\bme\s+llamo\s+\S+/, /\bme\s+l+amo\s+\S+/, /\bme\s+yamo\s+\S+/, /\bme\s+jamo\s+\S+/,
    /\bmi\s+nombre\s+es\s+\S+/, /\bsoy\s+\S+/
  ];
  const saysName=namePatterns.some(re=>re.test(lower));

  let correction="";
  if(/\byo\s+llamo\b/.test(lower)){ correction="Pequeño detalle: decimos «Me llamo…», no «Yo llamo»."; }

  let ok=false;
  if(saysName && tokens.length>=2){ ok=true; }
  else if(/cuantos anos tienes/i.test(normalizeEs(prompt))){
    ok=/tengo\s+\d+/.test(lower) || /tengo\s+.+\s+anos/.test(lower);
  } else {
    const hit=(t.keywords||[]).some(k=>lower.includes(normalizeEs(k)));
    const longEnough=tokens.length>=8 || sentenceCount>=2;
    ok=hit && longEnough;
  }
  return {ok, correction};
}

/* ===== STT（Web Speech） + インジケータ ===== */
const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
const rec=SpeechRecognition?new SpeechRecognition():null;
if(!rec){ alert('音声認識に未対応のブラウザです。Chrome/Edge をお試しください。'); }

if(rec){ rec.lang='es-ES'; rec.interimResults=true; rec.maxAlternatives=1; }
if(rec && sttLangSel){ sttLangSel.value=rec.lang; sttLangSel.addEventListener('change',()=>{ rec.lang=sttLangSel.value; }); }

/* WebAudio（レベルメータ） */
let audioCtx, analyser, mediaStream, levelAnimId, levelDataArray;
async function ensureMicStream(){
  if(mediaStream && mediaStream.active) return mediaStream;
  mediaStream=await navigator.mediaDevices.getUserMedia({audio:true, video:false});
  audioCtx=audioCtx||new (window.AudioContext||window.webkitAudioContext)();
  const src=audioCtx.createMediaStreamSource(mediaStream);
  analyser=audioCtx.createAnalyser(); analyser.fftSize=256; src.connect(analyser);
  levelDataArray=new Uint8Array(analyser.frequencyBinCount);
  return mediaStream;
}
function startLevelMeter(){
  if(!analyser||!levelCanvas) return; const ctx=levelCanvas.getContext('2d'); const W=levelCanvas.width,H=levelCanvas.height;
  function draw(){
    levelAnimId=requestAnimationFrame(draw);
    analyser.getByteFrequencyData(levelDataArray);
    const slice=levelDataArray.slice(2,32);
    const avg=slice.reduce((a,b)=>a+b,0)/slice.length; const norm=Math.min(1, avg/160);
    ctx.clearRect(0,0,W,H); ctx.fillStyle='#e9ecef'; ctx.fillRect(0,0,W,H);
    const barW=W*norm; const grad=ctx.createLinearGradient(0,0,barW,0);
    grad.addColorStop(0,'#34c759'); grad.addColorStop(0.7,'#ffcc00'); grad.addColorStop(1,'#ff3b30');
    ctx.fillStyle=grad; ctx.fillRect(0,0,barW,H);
    ctx.fillStyle='rgba(0,0,0,.08)'; [0.25,0.6,0.9].forEach(m=>ctx.fillRect(Math.floor(W*m),0,1,H));
  }
  draw(); if(micDot) micDot.classList.add('recording');
}
function stopLevelMeter(){
  if(levelAnimId) cancelAnimationFrame(levelAnimId);
  if(micDot) micDot.classList.remove('recording');
  if(levelCanvas){ const ctx=levelCanvas.getContext('2d'); ctx.clearRect(0,0,levelCanvas.width,levelCanvas.height); }
}

/* ===== 録音ボタン ===== */
if(startBtn){
  startBtn.onclick=async ()=>{
    if(!rec) return;
    startBtn.disabled=true; if(stopBtn) stopBtn.disabled=false;
    if(interimBox) interimBox.textContent=''; if(finalBox) finalBox.textContent='';
    if(confidenceBadge) confidenceBadge.textContent='conf: –';
    try{ await ensureMicStream(); startLevelMeter(); rec.start(); }
    catch(e){ startBtn.disabled=false; if(stopBtn) stopBtn.disabled=true; stopLevelMeter(); }
  };
}
if(stopBtn){
  stopBtn.onclick=()=>{
    if(!rec) return;
    rec.stop(); if(startBtn) startBtn.disabled=false; stopBtn.disabled=true; stopLevelMeter();
  };
}

/* ===== STTイベント（ライブ→評価→Gamify） ===== */
let speechTimer;
if(rec){
  rec.onstart=()=>{ speechTimer=setTimeout(()=>{ sayAsLucia("No te oigo bien. Acércate al micrófono o habla un poco más alto."); },30000); };

  rec.onresult=(e)=>{
    clearTimeout(speechTimer);
    let interim='', final=''; let confLast = 0;
    for(let i=e.resultIndex;i<e.results.length;i++){
      const res=e.results[i];
      if(res.isFinal){ final += res[0].transcript + ' '; confLast=res[0].confidence||0; }
      else { interim += res[0].transcript + ' '; }
    }
    if(interim && interimBox) interimBox.textContent = interim.trim();
    if(final){
      const finalText=final.trim(); if(finalBox) finalBox.textContent=finalText; log('U', finalText);
      updateChipsWith(finalText, confLast);
      const {ok, correction} = evaluateAnswer(finalText);
      if(ok){
        const praise=["¡Muy bien! Me encanta cómo hablas.","¡Genial! ¿Ves? ¡Es fácil!","¡Súper! ¡Dame otra frase más!"];
        const msg=praise[Math.floor(Math.random()*praise.length)];
        sayAsLucia(correction ? `${msg} ${correction}` : msg);
        if(autoMode && autoMode.checked) setTimeout(()=>nextPrompt(true), 1200);
      }else{
        const nudge = correction ? `Casi, casi. ${correction} Intenta otra vez.` : generateHint();
        sayAsLucia(nudge);
        if(autoMode && autoMode.checked) setTimeout(()=>nextPrompt(false), 1600);
      }
      save();
      if(confidenceBadge) confidenceBadge.textContent = `conf: ${confLast.toFixed(2)}`;
    }
  };

  rec.onerror=(e)=>{
    console.warn('rec.onerror',e);
    sayAsLucia("No te oigo bien. Habla cerca del micrófono o intenta otra vez.");
    if(startBtn) startBtn.disabled=false; if(stopBtn) stopBtn.disabled=true; stopLevelMeter();
  };
  rec.onend=()=>{ if(startBtn) startBtn.disabled=false; if(stopBtn) stopBtn.disabled=true; stopLevelMeter(); };
}

/* ===== 初期化 ===== */
function boot(){
  // 画像読み込み失敗の簡易フォールバック
  if(avatarImg){
    avatarImg.addEventListener('error', ()=>{
      avatarImg.replaceWith(Object.assign(document.createElement('div'), {
        id:'lucia-face', textContent:'👧', style:'font-size:64px;'
      }));
    });
  }
  sayAsLucia(currentPrompt());
  onPromptChanged();
}
setTimeout(boot, 400);

/* ===== 補助 ===== */
function onPromptChanged(){ sessionHits.clear(); combo=0; if(comboBar) comboBar.style.width='10%'; chipsRender(); }