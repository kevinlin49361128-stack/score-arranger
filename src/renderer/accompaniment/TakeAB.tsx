import { useEffect,useRef,useState } from 'react';
export function TakeAB({a,b}:{a:Blob;b:Blob}){
 const players=useRef<HTMLAudioElement[]>([]),current=useRef(0);const [message,setMessage]=useState('');
 useEffect(()=>{
  const urls=[a,b].map(blob=>URL.createObjectURL(blob));const audio=urls.map(url=>new Audio(url));players.current=audio;
  return()=>{for(const p of audio){p.pause();p.removeAttribute('src');p.load();}urls.forEach(url=>{URL.revokeObjectURL(url);});players.current=[];};
 },[a,b]);
 async function play(index:number){
  const p=players.current;if(p.length!==2)return;
  const time=p[current.current].currentTime;for(const item of p)item.pause();
  current.current=index;
  try{p[index].currentTime=Math.min(time,Number.isFinite(p[index].duration)?p[index].duration:time);await p[index].play();setMessage(`正在聽 ${index?'B':'A'}，保留錄音時間 ${time.toFixed(1)} 秒`);}catch{setMessage('錄音尚未就緒或播放被拒絕，請重試。');}
 }
 return <div><div className="acc-row"><button onClick={()=>void play(0)}>同時間切換琴聲 A</button><button onClick={()=>void play(1)}>同時間切換琴聲 B</button><button onClick={()=>{for(const p of players.current){p.pause();p.currentTime=0;}setMessage('已停止並回到錄音開頭。');}}>停止 A／B</button></div><p role="status">{message}</p><p className="acc-caption">依錄音經過時間切換；不是自動樂句對齊，也未校準兩次錄音起點。</p></div>;
}
