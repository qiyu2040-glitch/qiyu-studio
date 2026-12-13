import {Desk} from './components/Desk';
import { StudioHome } from './components/StudioHome';
import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
import { useStudioStore } from './store/studioStore';

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);

  useEffect(() => {
    const show=()=>{
      useStudioStore.setState({activeSidebarTab:null,agentOpen:false,editorDockOpen:false,expandedPanelNodeId:null});
      setHome(true);
    };
    window.addEventListener("studio-home",show);
    bootstrap().finally(()=>setReady(true));
    return ()=>window.removeEventListener("studio-home",show);
  }, [bootstrap]);

  const [home,setHome]=React.useState(true);
  const [ready,setReady]=React.useState(false);
  return <><InfiniteCanvas suspended={home}/>{!home&&<Desk/>}{home && (ready ? <StudioHome enter={()=>setHome(false)}/> : <div className="fixed inset-0 z-[250] grid place-items-center bg-zinc-950 text-zinc-400">正在载入画布…</div>)}</>;
}
