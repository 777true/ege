import express from "express";

const app = express();
const PORT = Number(process.env.PORT || 3000);
const FIPI_ORIGIN = "https://ege.fipi.ru";
const FIPI_BANK = FIPI_ORIGIN + "/bank";
const PROJECTS = new Set([
  "AC437B34557F88EA4115D2F374B0A07B",
  "AF0ED3F2557F8FFC4C06F80B6803FD26",
  "B9ACA5BBB2E19E434CD6BEC25284C67F"
]);

app.disable("x-powered-by");
app.use(express.json({limit:"2mb"}));

function getSessionCookie(headers) {
  let values=[];
  try { values=headers.getSetCookie?.() || []; } catch {}
  if (!values.length) {
    const single=headers.get("set-cookie");
    if (single) values=[single];
  }
  for (const value of values) {
    const match=value.match(/(?:^|,\s*)(PHPSESSID=[^;,\s]+)/i);
    if (match) return match[1];
  }
  return "";
}

async function fipiFetch(url, options={}, cookie="") {
  const headers=new Headers(options.headers || {});
  headers.set("User-Agent","Mozilla/5.0 (compatible; QUEST-EGE/1.0)");
  headers.set("Origin",FIPI_ORIGIN);
  headers.set("Referer",FIPI_BANK+"/index.php");
  if (cookie) headers.set("Cookie",cookie);
  const response=await fetch(url,{...options,headers,redirect:"follow",signal:AbortSignal.timeout(30000)});
  return {response,cookie:getSessionCookie(response.headers)||cookie};
}

app.get("/api/health",(_req,res)=>res.json({ok:true,service:"QUEST//EGE FIPI API",checkedAt:new Date().toISOString()}));

app.get("/api/fipi-status",async(req,res)=>{
  const subjects={math:"AC437B34557F88EA4115D2F374B0A07B",russian:"AF0ED3F2557F8FFC4C06F80B6803FD26",informatics:"B9ACA5BBB2E19E434CD6BEC25284C67F"};
  const proj=subjects[String(req.query.subject||"math")];
  if(!proj)return res.status(400).json({ok:false,error:"Unknown subject"});
  let stage="landing";
  try{
    const landing=await fipiFetch(FIPI_BANK+"/index.php");
    await landing.response.arrayBuffer();
    stage="questions";
    const result=await fipiFetch(FIPI_BANK+"/questions.php?proj="+encodeURIComponent(proj)+"&page=0&pagesize=10&init_filter_themes=1",{},landing.cookie);
    const bytes=Buffer.from(await result.response.arrayBuffer());
    const html=new TextDecoder("windows-1251").decode(bytes);
    const cards=(html.match(/class=["'][^"']*qblock[^"']*["']/gi)||[]).length;
    res.status(result.response.ok&&cards?200:502).json({ok:!!(result.response.ok&&cards),http:result.response.status,cookieReceived:!!result.cookie,taskCards:cards,contentType:result.response.headers.get("content-type")||"",message:cards?"ФИПИ отдаёт карточки заданий.":"ФИПИ ответил, но карточки не найдены."});
  }catch(error){
    res.status(502).json({ok:false,stage,error:String(error?.message||error),cause:String(error?.cause?.message||""),code:String(error?.cause?.code||""),name:String(error?.name||"Error")});
  }
});

app.post("/api/questions",async(req,res)=>{
  let cookie=typeof req.body.cookie==="string" && /^PHPSESSID=[A-Za-z0-9,-]+$/.test(req.body.cookie) ? req.body.cookie : "";
  try {
    const proj=String(req.body.proj||"");
    if(!PROJECTS.has(proj)) return res.status(400).json({ok:false,error:"Неизвестный предмет ФИПИ."});
    const page=Math.max(0,Math.min(200,Number(req.body.page)||0));
    const pagesize=Math.max(1,Math.min(50,Number(req.body.pagesize)||30));
    const landing=await fipiFetch(FIPI_BANK+"/index.php",{},cookie);
    cookie=landing.cookie;
    const landingHtml=await landing.response.text();
    if(!cookie){
      const match=landingHtml.match(/PHPSESSID=([A-Za-z0-9,-]+)/i);
      if(match) cookie="PHPSESSID="+match[1];
    }
    const target=FIPI_BANK+"/questions.php?proj="+encodeURIComponent(proj)+"&page="+page+"&pagesize="+pagesize+"&init_filter_themes=1";
    const result=await fipiFetch(target,{},cookie);
    cookie=result.cookie||cookie;
    if(!result.response.ok) return res.status(502).json({ok:false,error:"ФИПИ вернул HTTP "+result.response.status,cookie});
    const bytes=Buffer.from(await result.response.arrayBuffer());
    let html;
    try { html=new TextDecoder("windows-1251").decode(bytes); } catch { html=bytes.toString("utf8"); }
    if(!html.includes("qblock")) return res.status(502).json({ok:false,error:"ФИПИ не вернул карточки заданий. Возможно, сайт изменил страницу или сессия истекла.",cookie});
    res.json({ok:true,html,cookie});
  } catch(error) {
    res.status(502).json({ok:false,error:"Ошибка связи с ФИПИ: "+String(error?.message||error),cookie});
  }
});

app.post("/api/solve",async(req,res)=>{
  let cookie=typeof req.body.cookie==="string" && /^PHPSESSID=[A-Za-z0-9,-]+$/.test(req.body.cookie) ? req.body.cookie : "";
  try {
    const proj=String(req.body.proj||"");
    const guid=String(req.body.guid||"");
    const answer=String(req.body.answer??"");
    const token=String(req.body.csrftoken||"");
    if(!PROJECTS.has(proj)||!guid||!token) return res.status(400).json({ok:false,error:"Не хватает идентификатора задания или токена проверки."});
    const form=new URLSearchParams({proj,guid,answer,chkcode:"",ajax:"1",csrftoken:token});
    const result=await fipiFetch(FIPI_BANK+"/solve.php",{
      method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded; charset=UTF-8","X-Requested-With":"XMLHttpRequest"},
      body:form.toString()
    },cookie);
    cookie=result.cookie||cookie;
    const body=(await result.response.text()).trim();
    if(!result.response.ok) return res.status(502).json({ok:false,error:"ФИПИ не принял запрос проверки (HTTP "+result.response.status+").",cookie});
    res.json({ok:true,result:body,cookie});
  } catch(error) {
    res.status(502).json({ok:false,error:"Ошибка проверки через ФИПИ: "+String(error?.message||error),cookie});
  }
});

app.use(express.static(process.cwd(),{dotfiles:"deny",index:"index.html",maxAge:"1h"}));
app.listen(PORT,"0.0.0.0",()=>console.log("QUEST//EGE listening on "+PORT));
