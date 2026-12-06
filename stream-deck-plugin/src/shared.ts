// What every action shares: the one connection to the app, the icon table,
// and drawing a key or a touch strip. The Stream Deck glue lives here and in
// actions/; what the keys show is keys.ts, how they look is render.ts.
import WebSocket from 'ws';
import streamDeck, { type Action } from '@elgato/streamdeck';
import type { JsonObject } from '@elgato/utils';
import { createConnection, type CommandOutcome } from './connection';
import { LastSent } from './lastSent';
import { iconMarkup, type IconTable } from './icons';
import { renderKey, renderStrip } from './render';
import type { KeyView } from './keys';
import table from './generated/icons.json';

export const connection = createConnection({
  open: (url) => new WebSocket(url),
  log: (msg) => streamDeck.logger.info(msg),
});

const icons = table as IconTable;

const sent = new LastSent();

/** Forget what a key was last sent, so its next draw is sent whatever it is. */
export function forgetSent(id: string): void {
  sent.forget(id);
}

// A device that is unplugged and plugged in again starts blank (or with the
// manifest's image): what was sent to it before is no longer on its keys.
streamDeck.devices.onDeviceDidConnect(() => sent.clear());
streamDeck.devices.onDeviceDidDisconnect(() => sent.clear());

/** Draw a view on a key, or on a dial's touch strip, unless it is what the key
 * already shows. No action is declared for a Neo Infobar (the manifest's
 * Controllers), so nothing is drawn on one. */
export async function draw<S extends JsonObject>(action: Action<S>, view: KeyView): Promise<void> {
  const markup = iconMarkup(icons, view.icon) ?? (view.icon ? iconMarkup(icons, 'CircleCheck') : null);
  try {
    if (action.isDial()) {
      const canvas = renderStrip(view, markup);
      if (sent.isNew(action.id, canvas)) await action.setFeedback({ canvas });
    } else if (action.isKey()) {
      const image = renderKey(view, markup);
      if (!sent.isNew(action.id, image)) return;
      await action.setImage(image);
      await action.setTitle('');
    }
  } catch (err) {
    // Not known to have arrived: the next draw sends it again.
    sent.forget(action.id);
    throw err;
  }
}

/** Stream Deck's own feedback for a command: a tick when it worked (or was already done), a warning otherwise. */
export async function acknowledge<S extends JsonObject>(action: Action<S>, outcome: CommandOutcome): Promise<void> {
  const fine = outcome?.ok === true || outcome?.reason === 'too_soon';
  if (fine && action.isKey()) await action.showOk();
  else if (!fine && (action.isKey() || action.isDial())) await action.showAlert();
}

/** Run an async handler, logging instead of letting a rejection end the plugin. */
export function guard(what: string, fn: () => Promise<void>): void {
  fn().catch((err) => streamDeck.logger.error(`${what}: ${err instanceof Error ? err.message : err}`));
}
