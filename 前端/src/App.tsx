import { Toolbar, Canvas, UserList, HistoryPanel, JoinRoomDialog, ErrorToast, LayerPanel } from '@/components';
import { useStore } from '@/store/useStore';

export default function App() {
  const { roomID } = useStore();

  if (!roomID) {
    return (
      <>
        <JoinRoomDialog />
        <ErrorToast />
      </>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-gray-100 overflow-hidden">
      <Toolbar />
      <div className="flex-1 flex overflow-hidden">
        <LayerPanel />
        <Canvas />
        <UserList />
        <HistoryPanel />
      </div>
      <ErrorToast />
    </div>
  );
}
