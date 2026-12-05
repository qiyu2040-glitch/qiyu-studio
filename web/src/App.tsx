import React, { useEffect } from 'react';
import { InfiniteCanvas } from './components/InfiniteCanvas';
import { useStudioStore } from './store/studioStore';

export default function App() {
  const bootstrap = useStudioStore((s) => s.bootstrap);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  return <InfiniteCanvas />;
}
