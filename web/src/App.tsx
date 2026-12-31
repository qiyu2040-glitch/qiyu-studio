import {WorkflowHub} from './components/WorkflowHub';
import {StoryGuide} from './components/StoryGuide';
import {EditorTransfer} from './components/EditorTransfer';
import { Desk } from './components/Desk';
import type { HomePage } from './components/homeCatalog';
import { StudioHome } from './components/StudioHome';
import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
import { useStudioStore } from './store/studioStore';
import { UpdateDialog } from './components/UpdateDialog';
import { checkForUpdate, dismissUpdate, updateDismissed, type UpdateInfo } from './services/update';

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const [availableUpdate, setAvailableUpdate] = React.useState<UpdateInfo | null>(null);

  useEffect(() => {
    const show = (e: Event) => {
      const page = (e as CustomEvent<HomePage>).detail;
      setPage(page || 'home');
      useStudioStore.setState({
        activeSidebarTab: null,
        agentOpen: false,
        editorDockOpen: false,
        expandedPanelNodeId: null,
      });
      setHome(true);
    };
    window.addEventListener('studio-home', show);
    bootstrap().finally(() => setReady(true));
    return () => window.removeEventListener('studio-home', show);
  }, [bootstrap]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      checkForUpdate().then((update) => {
        if (!cancelled && update && (update.mandatory || !updateDismissed(update.version))) setAvailableUpdate(update);
      }).catch(() => { /* Update checks are best effort and never block the workbench. */ });
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  const [page, setPage] = React.useState<HomePage>('home');
  const [home, setHome] = React.useState(true);
  const [ready, setReady] = React.useState(false);
  return (
    <>
      <InfiniteCanvas suspended={home} />
      <WorkflowHub/>
      {!home&&<><EditorTransfer/><StoryGuide/></>}
      {!home && <Desk />}
      {availableUpdate && (
        <UpdateDialog
          update={availableUpdate}
          onClose={() => setAvailableUpdate(null)}
          onDismissVersion={() => {
            dismissUpdate(availableUpdate.version);
            setAvailableUpdate(null);
          }}
        />
      )}
      {home &&
        (ready ? (
          <StudioHome initial={page} enter={() => setHome(false)} />
        ) : (
          <div className="fixed inset-0 z-[250] grid place-items-center bg-zinc-950 text-zinc-400">
            正在载入画布…
          </div>
        ))}
    </>
  );
}
