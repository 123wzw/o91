import { useEffect } from 'react';
import { useStore } from '@/store/useStore';

export function ErrorToast() {
  const { error, clearError } = useStore();

  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => {
        clearError();
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [error, clearError]);

  if (!error) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 animate-slide-up">
      <div className="bg-red-500 text-white px-6 py-3 rounded-lg shadow-lg flex items-center gap-3">
        <span className="text-lg">⚠️</span>
        <span className="font-medium">{error}</span>
        <button
          onClick={clearError}
          className="ml-2 hover:bg-red-600 rounded p-1 transition-colors"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
