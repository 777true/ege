const FIPI_ORIGIN = "https://ege.fipi.ru";
const FIPI_BANK = FIPI_ORIGIN + "/bank";
const ALLOWED_PROJECTS = new Set([
  "AC437B34557F88EA4115D2F374B0A07B",
  "AF0ED3F2557F8FFC4C06F80B6803FD26",
  "B9ACA5BBB2E19E434CD6BEC25284C67F"
]);
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
};
function json(data,status=200){
  return new Response(JSON.stringify(data),{status,headers:{...CORS_HEADERS,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
}
function sessionCookie(headers){
  let values=[];
  try{if(typeof headers.getSetCookie==="function")values=headers.getSetCookie()}catch{}
  if(!values.length){const value=headers.get("set-cookie");if(value)values=[value]}
  for(const value of values){const match=value.match(/(?:^|,\s*)(PHPSESSID=[^;,\s]+)/i);if(match)return match[1]}
  return "";
}
async function callFipi(url,options={},cookie=""){
  const headers=new Headers(options.headers||{});
  headers.set("User-Agent","Mozilla/5.0 (compatible; QUEST-EGE/1.0)");
  headers.set("Origin",FIPI_ORIGIN);
  headers.set("Referer",FIPI_BANK+"/index.php");
  if(cookie)headers.set("Cookie",cookie);
  const response=await fetch(url,{...options,headers,redirect:"follow"});
  return {response,cookie:sessionCookie(response.headers)||cookie};
}
export default {
  async fetch(request){
    const url=new URL(request.url);
    if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS_HEADERS});
    if(url.pathname==="/api/health"&&request.method==="GET"){
      return json({ok:true,service:"QUEST//EGE FIPI bridge",checkedAt:new Date().toISOString()});
    }
    if(request.method!=="POST")return json({ok:false,error:"Use POST /api/questions or /api/solve."},405);
    let body;
    try{body=await request.json()}catch{return json({ok:false,error:"Request body must be valid JSON."},400)}
    let cookie=typeof body.cookie==="string"&&/^PHPSESSID=[A-Za-z0-9,-]+$/.test(body.cookie)?body.cookie:"";
    try{
      if(url.pathname==="/api/questions"){
        const proj=String(body.proj||"");
        if(!ALLOWED_PROJECTS.has(proj))return json({ok:false,error:"Неизвестный предмет ФИПИ."},400);
        const page=Math.max(0,Math.min(200,Number.isFinite(Number(body.page))?Number(body.page):0));
        const pagesize=Math.max(1,Math.min(50,Number.isFinite(Number(body.pagesize))?Number(body.pagesize):30));
        const landing=await callFipi(FIPI_BANK+"/index.php",{},cookie);
        cookie=landing.cookie;
        const landingText=await landing.response.text();
        if(!cookie){
          const match=landingText.match(/PHPSESSID=([A-Za-z0-9,-]+)/i);
          if(match)cookie="PHPSESSID="+match[1];
        }
        const target=FIPI_BANK+"/questions.php?proj="+encodeURIComponent(proj)+"&page="+page+"&pagesize="+pagesize+"&init_filter_themes=1";
        const result=await callFipi(target,{},cookie);
        cookie=result.cookie||cookie;
        if(!result.response.ok)return json({ok:false,error:"ФИПИ вернул HTTP "+result.response.status+". Попробуй ещё раз.",cookie},502);
        const bytes=await result.response.arrayBuffer();
        let html;
        try{html=new TextDecoder("windows-1251").decode(bytes)}catch{html=new TextDecoder().decode(bytes)}
        if(!html.includes("qblock")){
          return json({ok:false,error:"ФИПИ не вернул карточки заданий. Сессия могла истечь или сайт изменил страницу.",cookie},502);
        }
        return json({ok:true,html,cookie});
      }
      if(url.pathname==="/api/solve"){
        const proj=String(body.proj||""),guid=String(body.guid||""),answer=String(body.answer??""),token=String(body.csrftoken||"");
        if(!ALLOWED_PROJECTS.has(proj)||!guid||!token)return json({ok:false,error:"Не хватает идентификатора задания или токена проверки."},400);
        const form=new URLSearchParams({proj,guid,answer,chkcode:"",ajax:"1",csrftoken:token});
        const result=await callFipi(FIPI_BANK+"/solve.php",{
          method:"POST",
          headers:{"Content-Type":"application/x-www-form-urlencoded; charset=UTF-8","X-Requested-With":"XMLHttpRequest"},
          body:form.toString()
        },cookie);
        cookie=result.cookie||cookie;
        const responseText=(await result.response.text()).trim();
        if(!result.response.ok)return json({ok:false,error:"ФИПИ не принял запрос проверки (HTTP "+result.response.status+").",cookie},502);
        return json({ok:true,result:responseText,cookie});
      }
      return json({ok:false,error:"API endpoint not found."},404);
    }catch(error){
      return json({ok:false,error:"Ошибка связи с ФИПИ: "+String(error&&error.message||error),cookie},502);
    }
  }
};