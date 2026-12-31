import {useState} from 'react'
const groups=[
 ['画布编辑',['Ctrl + S','立即保存'],['Ctrl + K','创作台与全局搜索'],['Ctrl + F','画布搜索，回车定位首个结果'],['Ctrl + Z','撤销'],['Ctrl + Y / Ctrl + Shift + Z','重做'],['Ctrl + A','全选节点'],['Ctrl + C / Ctrl + V','复制、粘贴节点和内部连线（同项目）'],['Ctrl + 拖动','拖出节点或整组副本'],['Ctrl + D','就近创建副本'],['Delete / Backspace','删除节点或断开选中连线'],['Ctrl + G','打组'],['Shift + 单击','加选或取消选择'],['Alt + 拖动','单独移动组内节点，暂时关闭吸附'],['左键框选','批量操作与串行渲染'],['空白处拖框穿过连线','选中多条连线，Shift + 单击增减'],['Alt + 空白处框选','只选择连线，忽略节点'],['双击空白','创建节点'],['Esc','关闭展开面板或取消连线选择']],
 ['视图与工具',['V / C / M','选择 / 连线 / 小地图'],['空格 + 拖动','平移画布'],['中键或右键拖动','平移画布'],['Ctrl + 加号 / 减号','放大 / 缩小'],['Shift + F','聚焦所选节点，未选时显示全图'],['F','选中视频后全屏']],
 ['首页搜索',['Enter','打开首个匹配画布'],['Esc','清空搜索'],['空格','分隔多个关键词']],
 ['参考图库',['← / →','在当前页切换素材（非输入状态）'],['PageUp / PageDown','上一页 / 下一页'],['Esc','关闭参考图库']],
 ['素材与工作流',['@ / ＠','提示词引用素材'],['右键工作流','参数与删除管理'],['长按拖动','工作流排序'],['右键角色','删除角色'],['Ctrl + J','浏览器下载历史（视浏览器而定）']],
 ['全屏视频',['空格 / K','播放或暂停'],['← / →','前后跳转 2 秒'],['Shift + ← / →','前后跳转 5 秒'],['↑ / ↓','音量增减 10%'],['M','静音切换'],[', / .','暂停时前后移动 1/24 秒'],['F / Esc','退出全屏']],
 ['图片预览',['+ / −','放大 / 缩小'],['0','重置视图'],['Esc','关闭预览']],
 ['3D 骨骼导演台',['Q / W / E / R','选择 / 移动 / 旋转 / 缩放'],['中键 / Alt + 中键','平移 / 环绕视图'],['F / L / T / P','前 / 左 / 顶 / 透视'],['Z','聚焦选中对象'],['X / G','切换操控器 / 网格'],['K','添加或更新关键帧'],['空格','播放或暂停预览'],['F3','线框与实体切换'],['Ctrl + Z / Y','撤销 / 重做']],
 ['创作助手',['↑ / ↓','切换候选项'],['Enter','确认候选或发送'],['Shift + Enter','换行']]
] as [string,...[string,string][]][]
export function Shortcuts(){
 const [query,set]=useState('')
 const normalize=(word:string)=>word.toLowerCase().replace(/control/g,'ctrl').replace(/escape/g,'esc').replace(/delete/g,'del').replace(/加号/g,'+').replace(/减号|−/g,'-').replace(/\s/g,'')
 const terms=query.trim().split(/\s+/).map(normalize)
 const results=groups.map(([name,...items])=>({name,shown:items.filter(pair=>{
   const text=normalize(name+pair.join(''))
   return terms.every(t=>text.includes(t)||text.split('+').join('').includes(t))
 })})).filter(x=>x.shown.length)
 return <><input className="mb-2 w-full rounded-lg bg-black/30 p-2 outline-none focus:ring-1 focus:ring-sky-500" placeholder="搜索快捷键或操作…" value={query} onChange={e=>set(e.target.value)} onKeyDown={e=>{if(e.key!=='Escape')e.stopPropagation()}}/>
 <div className="max-h-[62vh] overflow-y-auto overscroll-contain pr-2" onWheel={e=>e.stopPropagation()}>{!results.length&&<p className="p-3 text-zinc-400">没有匹配的操作　<button className="text-sky-300" onClick={()=>set('')}>清空搜索</button></p>}{results.map(({name,shown})=>{
 return shown.length?<section key={name}><h4 className="py-2 text-sky-300">{name}</h4>{shown.map(([keys,label])=><div key={keys} className="flex items-center justify-between gap-2 border-b border-white/5 py-1.5"><kbd className="rounded bg-white/[.06] px-1.5 py-0.5 font-sans">{keys}</kbd><span className="text-right text-zinc-400">{label}</span></div>)}</section>:null
 })}</div></>
}
