import { Game } from './game/Game';

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');

  if (!canvas || !uiRoot) {
    throw new Error('Missing #game-canvas or #ui-root mount elements in index.html');
  }

  const game = new Game(canvas, uiRoot);

  window.addEventListener('beforeunload', () => {
    game.dispose();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
