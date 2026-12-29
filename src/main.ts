import '@fontsource/oswald/cyrillic-400.css';
import '@fontsource/oswald/cyrillic-500.css';
import '@fontsource/oswald/cyrillic-600.css';
import '@fontsource/oswald/cyrillic-700.css';
import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/oswald/latin-700.css';
import '@fontsource/pt-serif/cyrillic-400.css';
import '@fontsource/pt-serif/cyrillic-700.css';
import '@fontsource/pt-serif/latin-400.css';
import '@fontsource/pt-serif/latin-700.css';
import './style.css';
import { Game } from './game/Game';

const bootText = document.getElementById('boot-text');
const container = document.getElementById('scene-container');

function fail(message: string, error?: unknown): void {
  console.error('[ПУПС]', message, error);
  if (bootText) {
    bootText.textContent = message;
    bootText.style.color = '#d7a05a';
  }
}

if (!container) {
  fail('Не найден контейнер сцены.');
} else {
  try {
    const game = new Game(container);
    game.init().catch((error: unknown) => {
      fail('Не удалось загрузить сцену. Обнови страницу или открой её в Chrome с поддержкой WebGL.', error);
    });
    (window as unknown as { __PUPS_GAME__?: Game }).__PUPS_GAME__ = game;
  } catch (error) {
    fail('WebGL недоступен. Открой страницу в браузере с аппаратным ускорением.', error);
  }
}
