"use strict";
const API_BASE = (window.QUEST_API || location.origin).replace(/\/$/, "");
const SUBJECTS = {
  math:{label:"Математика профиль",id:"AC437B34557F88EA4115D2F374B0A07B",max:19},
  russian:{label:"Русский язык",id:"AF0ED3F2557F8FFC4C06F80B6803FD26",max:27},
  informatics:{label:"Информатика",id:"B9ACA5BBB2E19E434CD6BEC25284C67F",max:27}
};
const $ = id => document.getElementById(id);
const STORAGE_KEY = "quest_ege_progress_v1";
const freshData = () => ({history:[],mistakes:[],saved:[],days:{},lastStudy:null,streak:0});
let data;
try { data = {...freshData(), ...JSON.parse(localStorage.getItem(STORAGE_KEY)||"{}")}; } catch { data=freshData(); }
let tasks=[], currentIndex=0, currentTask=null, fipiCookie=localStorage.getItem("quest_ege_fipi_cookie")||"";
const dateKey = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
const todayKey = () => dateKey(new Date());
const persist = () => localStorage.setItem(STORAGE_KEY,JSON.stringify(data));
const escapeHTML = value => String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
function safeTaskHTML(raw){
  const doc=new DOMParser().parseFromString("<div>"+(raw||"")+"</div>","text/html");
  const root=doc.body.firstElementChild;
  const allowed=new Set(["P","BR","B","STRONG","I","EM","U","SUB","SUP","SPAN","DIV","TABLE","TBODY","THEAD","TR","TD","TH","UL","OL","LI","IMG","A","CENTER","FONT"]);
  const walk=node=>{
    [...node.childNodes].forEach(child=>{
      if(child.nodeType===1){
        if(!allowed.has(child.tagName)){child.replaceWith(...child.childNodes);return}
        [...child.attributes].forEach(attr=>{
          const name=attr.name.toLowerCase();
          if(name.startsWith("on")||name==="style"||name==="srcset"||name==="id"||name==="class"||name==="srcdoc")child.removeAttribute(attr.name);
        });
        if(child.tagName==="IMG"){
          const src=child.getAttribute("src")||"";
          const absolute=src.startsWith("http")?src:new URL(src.replace(/^\//,""),"https://ege.fipi.ru/bank/").href;
          if(!absolute.startsWith("https://ege.fipi.ru/"))child.remove();
          else child.setAttribute("src",absolute);
          child.setAttribute("loading","lazy");child.setAttribute("alt","Иллюстрация к заданию");
        }
        if(child.tagName==="A"){
          const href=child.getAttribute("href")||"";
          if(!/^https?:\/\//i.test(href))child.removeAttribute("href");
          else {child.setAttribute("target","_blank");child.setAttribute("rel","noopener noreferrer")}
        }
        walk(child);
      }
    });
  };
  if(root)walk(root);
  return root?root.innerHTML:escapeHTML(raw);
}
function updateStats(){
  const history=data.history||[], checked=history.filter(x=>x.checked);
  $( "solvedCount").textContent=history.length;
  $("accuracy").textContent=checked.length?Math.round(checked.filter(x=>x.correct).length/checked.length*100)+"%":"—";
  const count=data.days[todayKey()]||0;
  $("todayCount").textContent=count+" / 5";
  $("dailyProgress").style.width=Math.min(100,count*20)+"%";
  $("streak").innerHTML=(data.streak||0)+' <small>дней</small>';
  $("mistakeCount").textContent=(data.mistakes||[]).length;
  $("savedCount").textContent=(data.saved||[]).length;
  $("history").innerHTML=history.length?history.slice(-7).reverse().map(item=>'<div class="history-item"><div>'+escapeHTML(item.subject)+'<small>'+escapeHTML(item.date)+' · '+escapeHTML(item.preview)+'</small></div><b class="'+(item.correct?"ok":item.checked?"no":"")+'">'+(item.checked?(item.correct?"ВЕРНО":"ОШИБКА"):"НЕ ПРОВЕРЕНО")+'</b></div>').join(""):'<div class="history-empty">Здесь появится твоя история решений.</div>';
}
function setStatus(message,error=false){
  const el=$("status");el.classList.remove("hidden");el.classList.toggle("error",error);
  el.innerHTML='<span class="status-symbol">'+(error?"!":"⌁")+'</span><div><strong>'+ (error?"Не получилось загрузить задания.":"Подключение")+'</strong><p>'+escapeHTML(message)+'</p></div>';
}
function hideStatus(){$("status").classList.add("hidden")}
async function api(action,payload={}){
  if(API_BASE.includes("YOUR-WORKER"))throw new Error("Сервер ФИПИ ещё не подключён. См. инструкцию запуска в README.");
  let response;
  try{
    response=await fetch(API_BASE+"/api/"+action,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,cookie:fipiCookie})});
  }catch(e){throw new Error("Не удалось связаться с сервером приложения. Проверь подключение к интернету.")}
  let result;try{result=await response.json()}catch{throw new Error("Сервер вернул некорректный ответ.")}
  if(result.cookie){fipiCookie=result.cookie;localStorage.setItem("quest_ege_fipi_cookie",fipiCookie)}
  if(!response.ok||!result.ok)throw new Error(result.error||("HTTP "+response.status));
  return result;
}
function parseFipiHTML(html){
  const doc=new DOMParser().parseFromString(html,"text/html");
  return [...doc.querySelectorAll("div.qblock")].map(block=>{
    const id=block.id||"",condition=block.querySelector("td.cell_0")||block.querySelector("td[class*=cell]")||block.querySelector("td")||block,info=id?doc.querySelector("#i"+id.slice(1)):null;
    const guid=block.querySelector('input[name="guid"]')?.value||"";
    const token=block.querySelector('input[name="csrftoken"]')?.value||"";
    const choices=[...block.querySelectorAll('input[type="radio"]')].map(input=>({value:input.value,label:input.parentElement?.innerText?.trim()||input.value}));
    return {id,guid,token,text:condition?.innerText?.trim()||"",html:condition?.innerHTML||"",metadata:info?.innerText?.trim()||"",choices,images:[...(condition?.querySelectorAll("img")||[])].map(img=>{const src=img.getAttribute("src")||"";return src.startsWith("http")?src:"https://ege.fipi.ru/bank/"+src.replace(/^\//,"")})};
  }).filter(task=>task.guid&&task.text);
}
function fillTaskNumbers(){
  const subject=SUBJECTS[$("subject").value],select=$("taskNumber"),old=select.value;
  select.innerHTML='<option value="">Любой номер</option>'+Array.from({length:subject.max},(_,i)=>'<option value="'+(i+1)+'">№ '+(i+1)+'</option>').join("");
  if(old&&Number(old)<=subject.max)select.value=old;
}
function matchesNumber(task,number){
  if(!number)return true;
  const text=(task.metadata+" "+task.text.slice(0,120)).replace(/\s+/g," ");
  return new RegExp("(?:№|задани\\s*)?\\s*"+number+"(?:\\D|$)","i").test(text);
}
async function loadTasks(){
  $("loadBtn").disabled=true;$("loadBtn").querySelector("span").textContent="Загружаю…";
  $("taskCard").classList.add("hidden");setStatus("Получаю свежую выборку из открытого банка ФИПИ.");
  try{
    const subject=SUBJECTS[$("subject").value],result=await api("questions",{proj:subject.id,page:0,pagesize:50});
    let loaded=parseFipiHTML(result.html||"");
    if(!loaded.length)throw new Error("Страница ФИПИ получена, но формат заданий не распознан. Возможно, ФИПИ обновил разметку.");
    const mode=$("mode").value;
    if(mode==="mistakes")loaded=loaded.filter(task=>(data.mistakes||[]).includes(task.guid));
    if(mode==="saved")loaded=loaded.filter(task=>(data.saved||[]).includes(task.guid));
    const number=$("taskNumber").value;
    if(number)loaded=loaded.filter(task=>matchesNumber(task,number));
    const difficulty=$("difficulty").value;
    if(difficulty!=="any"){
      const difficultyPattern=difficulty==="basic"?/базов|легк/i:/повышен|высок|сложн/i;
      const tagged=loaded.filter(task=>/базов|легк|повышен|высок|сложн/i.test(task.metadata));
      if(tagged.length)loaded=tagged.filter(task=>difficultyPattern.test(task.metadata));
    }
    if(!loaded.length)throw new Error("В этой выборке нет заданий с такими фильтрами. Попробуй другой номер или загрузи все задания.");
    if($("order").value==="random")loaded.sort(()=>Math.random()-.5);
    tasks=loaded;currentIndex=0;renderTask();hideStatus();
  }catch(error){setStatus(error.message,true)}
  finally{$("loadBtn").disabled=false;$("loadBtn").querySelector("span").textContent="Начать тренировку"}
}
function renderTask(){
  currentTask=tasks[currentIndex];if(!currentTask)return;
  $("taskCard").classList.remove("hidden");$("taskTitle").textContent=SUBJECTS[$("subject").value].label;
  $("taskTag").textContent="ФИПИ · ОТКРЫТЫЙ БАНК";$("taskIndex").textContent=(currentIndex+1)+" / "+tasks.length;
  $("taskText").innerHTML=safeTaskHTML(currentTask.html)||escapeHTML(currentTask.text);
  $("taskImages").innerHTML="";
  if(currentTask.choices.length){
    $("answerArea").innerHTML=currentTask.choices.map((choice,i)=>'<label class="choice"><input type="radio" name="fipiAnswer" value="'+escapeHTML(choice.value)+'"><span>'+escapeHTML(choice.label||("Вариант "+(i+1)))+'</span></label>').join("");
  }else{
    $("answerArea").innerHTML='<input id="answerInput" type="text" inputmode="text" autocomplete="off" placeholder="Введи ответ">';
  }
  $("feedback").className="feedback hidden";$("explanation").classList.add("hidden");
  $("bookmarkBtn").textContent=(data.saved||[]).includes(currentTask.guid)?"★":"☆";
  $("nextBtn").disabled=currentIndex>=tasks.length-1;
}
function getAnswer(){
  const selected=document.querySelector('input[name="fipiAnswer"]:checked');
  return selected?selected.value:($("answerInput")?.value||"").trim();
}
function updateStreak(){
  const today=todayKey(),yesterdayDate=new Date();yesterdayDate.setDate(yesterdayDate.getDate()-1);const yesterday=dateKey(yesterdayDate);
  if(data.lastStudy===today)return;
  data.streak=data.lastStudy===yesterday?(data.streak||0)+1:1;
  data.lastStudy=today;
}
function addAttempt(correct,checked,answer){
  const today=todayKey();data.days[today]=(data.days[today]||0)+1;updateStreak();
  data.history.push({subject:SUBJECTS[$("subject").value].label,date:today,preview:currentTask.text.slice(0,85),guid:currentTask.guid,correct,checked,answer});
  if(checked&&!correct&&!data.mistakes.includes(currentTask.guid))data.mistakes.push(currentTask.guid);
  if(correct)data.mistakes=data.mistakes.filter(guid=>guid!==currentTask.guid);
  if(data.history.length>500)data.history=data.history.slice(-500);
  persist();updateStats();
}
async function checkAnswer(){
  if(!currentTask)return;
  const answer=getAnswer(),feedback=$("feedback");
  if(!answer){feedback.textContent="Сначала введи или выбери ответ.";feedback.className="feedback bad";return}
  $("checkBtn").disabled=true;
  try{
    const result=await api("solve",{proj:SUBJECTS[$("subject").value].id,guid:currentTask.guid,answer,csrftoken:currentTask.token});
    const raw=String(result.result??result.code??"").trim(),match=raw.match(/^[\s"'\[]*([0-3])(?:\D|$)/),code=match?match[1]:raw;
    if(code==="3"||code==="1"){
      feedback.textContent="Верно. ФИПИ принял ответ.";feedback.className="feedback good";addAttempt(true,true,answer);
    }else if(code==="2"){
      feedback.textContent="Ответ неверный. Задание добавлено в подборку ошибок.";feedback.className="feedback bad";addAttempt(false,true,answer);
    }else if(code==="0"){
      feedback.textContent="ФИПИ не смог проверить это задание. Попробуй загрузить новую выборку.";feedback.className="feedback bad";addAttempt(false,false,answer);
    }else{
      feedback.textContent="ФИПИ вернул нестандартный ответ проверки: "+raw.slice(0,160)+". Результат не засчитан.";feedback.className="feedback bad";addAttempt(false,false,answer);
    }
  }catch(error){feedback.textContent="Проверка не завершилась: "+error.message;feedback.className="feedback bad"}
  finally{$("checkBtn").disabled=false}
}
function showApproach(){
  if(!currentTask)return;
  const text=(currentTask.metadata+" "+currentTask.text).toLowerCase();
  let advice="1. Прочитай условие до конца. 2. Выпиши, что дано и что требуется найти. 3. Решай по шагам и проверь, что ответ соответствует формату.";
  if(/уравнен|корн|неравен/.test(text))advice="Алгоритм: перенеси всё в одну сторону, определи допустимые значения, выбери подходящий метод решения и обязательно проверь корни в исходном условии.";
  else if(/процент|концентрац|смес/.test(text))advice="Алгоритм: обозначь исходную величину за 100% или за x, переведи проценты в десятичные дроби, составь равенство и проверь единицы измерения.";
  else if(/график|таблиц|диаграмм/.test(text))advice="Алгоритм: сначала прочитай подписи осей и единицы измерения, затем найди нужное значение на графике или в таблице и только после этого выполняй вычисления.";
  else if(/вероятност/.test(text))advice="Алгоритм: определи число всех равновозможных исходов, число благоприятных исходов и используй отношение благоприятных исходов к общему числу.";
  $("explanation").textContent=advice+" Это учебный ориентир, а не официальный разбор ФИПИ."; $("explanation").classList.remove("hidden");
}
function nextTask(){
  if(currentIndex<tasks.length-1){currentIndex++;renderTask()}
  else setStatus("Эта выборка закончилась. Нажми «Начать тренировку», чтобы загрузить свежие задания.");
}
function toggleBookmark(){
  if(!currentTask)return;const pos=data.saved.indexOf(currentTask.guid);
  if(pos>=0)data.saved.splice(pos,1);else data.saved.push(currentTask.guid);
  persist();updateStats();$("bookmarkBtn").textContent=pos>=0?"☆":"★";
}
function resetProgress(){
  if(!confirm("Удалить историю, ошибки и избранное на этом устройстве?"))return;
  data=freshData();persist();updateStats();
}
$("loadBtn").addEventListener("click",loadTasks);
$("subject").addEventListener("change",fillTaskNumbers);
$("checkBtn").addEventListener("click",checkAnswer);
$("nextBtn").addEventListener("click",nextTask);
$("hintBtn").addEventListener("click",showApproach);
$("bookmarkBtn").addEventListener("click",toggleBookmark);
$("clearBtn").addEventListener("click",resetProgress);
$("mistakesShortcut").addEventListener("click",()=>{$("mode").value="mistakes";loadTasks()});
fillTaskNumbers();updateStats();
if("serviceWorker" in navigator && location.protocol.startsWith("http"))navigator.serviceWorker.register("./sw.js").catch(()=>{});
