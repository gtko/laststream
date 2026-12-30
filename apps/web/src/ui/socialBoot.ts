import '../styles/convwin.css';
import { toast } from './dom';
import { mountSocialSidebar, openSidebar, setConversationRenderer, setWatchWithHandler } from './socialSidebar';
import { createConversationRenderer } from './socialChat';
import { configureSocialConv } from './socialConv';
import './socialProfile';
import './partylobby';
import { configureShareDialog } from './shareDialog';
import { markSocialReady, registerSocialHook } from './socialHooks';
import { createWatchWithHandler } from '../data/watchWith';
import { playBest } from '../player/sessionLoader';

export { openSidebar };

let booted: Promise<void> | null = null;

export function bootSocial() {
  if (!booted) {
    booted = Promise.resolve().then(() => {
      const socialLaunch = (...[request, opener, opts]: Parameters<typeof playBest>) => Promise.resolve(playBest(request, opener, opts)).catch(() => undefined);
      setConversationRenderer(createConversationRenderer({ launch: socialLaunch, toast }));
      setWatchWithHandler(createWatchWithHandler({ launch: socialLaunch, toast }));
      registerSocialHook('launchPlayback', socialLaunch);
      configureSocialConv({ launch: socialLaunch, toast });
      configureShareDialog({ toast });
      mountSocialSidebar();
      markSocialReady();
    });
  }
  return booted;
}
