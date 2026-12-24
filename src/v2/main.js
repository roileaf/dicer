import {
  DiceLabelInk,
  DiceMaterial,
  DiceSFX,
  DiceSystem,
  TabletopObject,
} from 'dice-so-nice/api.js';
import { registerEffects } from './effects/classes.js';
import { celebrationReaction, createReactions, registerReactions } from './effects/reactions.js';
import { registerLighting } from './lighting.js';
import { registerBodies } from './materials/bodies.js';
import { registerInks } from './materials/inks.js';
import { registerInsideMotion, registerResin } from './materials/resin.js';
import { registerLaunch } from './pets/launch.js';
import { createPets, registerPets } from './pets/pets.js';
import { openPetWindow, registerPetWindow } from './pets/window.js';
import { registerQuality } from './quality/controller.js';
import { registerSounds } from './sounds/register.js';
import { createVoices, registerVoiceSettings } from './sounds/voices.js';
import { BUILTIN_THEMES } from '../themes/themes.js';
import { openThemeBrowser, registerThemeBrowser } from './themes/browser.js';
import { dsnAppearance } from './themes/dsn-look.js';
import { defineFonts, preloadFonts, registerFonts } from './themes/fonts.js';
import { registerIconSystems } from './themes/icons.js';
import { carryThemes } from './themes/migrate.js';

export const DSN_ID = 'dice-so-nice';
const MODULE = 'dicer';

export function onDiceSoNiceReady(dice3d) {
  try {
    registerLighting(dice3d);
  } catch (err) {
    console.error('dicer: cannot register the studio lighting', err);
  }
  try {
    registerSounds(dice3d);
  } catch (err) {
    console.error('dicer: cannot register the impact sounds', err);
  }
  try {
    const react = celebrationReaction(DiceSFX, { voices });
    registerBodies(dice3d, DiceMaterial, react);
    registerResin(dice3d, DiceMaterial, react);
  } catch (err) {
    console.error('dicer: cannot register the body materials', err);
  }
  try {
    registerInks(dice3d, DiceLabelInk);
  } catch (err) {
    console.error('dicer: cannot register the number inks', err);
  }
  try {
    registerIconSystems(dice3d, DiceSystem);
  } catch (err) {
    console.error('dicer: cannot register the d20 icons', err);
  }
  try {
    registerEffects(dice3d, DiceSFX);
  } catch (err) {
    console.error('dicer: cannot register the effects', err);
  }
}

Hooks.once('diceSoNiceReady', (dice3d) => {
  onDiceSoNiceReady(dice3d);
  carryThemes().catch((err) => console.error('dicer: cannot carry over the Dicer 1 theme', err));
});

registerInsideMotion();
registerQuality();
const voices = createVoices();
const pets = registerPets(TabletopObject, Hooks, createPets({ TabletopObject, voices }));
registerLaunch();
const reactions = registerReactions(Hooks, createReactions());

Hooks.once('init', () => {
  defineFonts();
  preloadFonts(registerFonts());
  registerThemeBrowser();
  registerPetWindow();
  registerVoiceSettings();
  const module = game.modules.get(MODULE);
  if (module)
    module.api = {
      openThemes: openThemeBrowser,
      themeLook: (id) => {
        const theme = BUILTIN_THEMES.find((t) => t.id === id);
        return theme ? dsnAppearance(theme) : null;
      },
      playEffect: reactions.play,
      openPet: openPetWindow,
      pets,
    };
});

Hooks.once('ready', () => {
  if (game.modules.get(DSN_ID)?.active) return;
  if (game.user?.isGM)
    ui.notifications.error(game.i18n.localize('DICER.V2.NeedsDsn'), { permanent: true });
});
