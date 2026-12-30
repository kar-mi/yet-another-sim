import { InputController } from "./input";
import { loadSettings, saveSettings, type Settings } from "./settings";
import type { NetClient } from "./net";
import { replayRepository } from "./replayRepository";
import { SessionController, type SessionEnd } from "./sessionController";
import { LiveView, ReplayView, type SessionView, type ViewContext } from "./sessionViews";
import { GuidedTour } from "./ui/GuidedTour";
import { HudLayoutManager } from "./ui/HudLayoutManager";
import { LandingScreen, LobbyScreen, type SessionEntry } from "./ui/MainMenu";
import { ReplayBrowser } from "./ui/ReplayBrowser";
import { SessionToolbar } from "./ui/SessionToolbar";
import { SettingsPanel } from "./ui/SettingsPanel";

const RETURNED_NOTICE = "The raid ended because no participants were left. Everyone is back in the lobby.";
const EXPIRED_NOTICE = "Session expired";
const BOOT_FADE_MS = 220;

export class App {
  private readonly settings = loadSettings();
  private readonly input = new InputController();
  private readonly tour = new GuidedTour(this.input);
  private readonly hudLayout: HudLayoutManager;
  private readonly settingsPanel: SettingsPanel;
  private view: SessionView | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly net: NetClient) {
    const { settings, input, tour } = this;
    this.hudLayout = new HudLayoutManager(settings.hudLayout, settings.uiScale, layout => this.changeSettings({ hudLayout: layout }));
    input.setKeyBindings(settings.keyBindings);
    input.setControllerBindings(settings.controllerBindings);
    input.setControllerDeadzone(settings.controllerDeadzone);
    input.setControlScheme(settings.controlScheme);
    this.settingsPanel = new SettingsPanel({ settings, input, hudLayout: this.hudLayout, tour });
  }

  async run(linkedSessionId: string | null): Promise<void> {
    let sessionId = linkedSessionId ?? await this.openLanding();
    let notice: string | undefined;
    for (;;) {
      const lobby = new LobbyScreen(this.net, sessionId, notice).open();
      this.hideBootLoading();
      const entry = await lobby;
      const end = entry.kind === "expired" ? "expired" : await this.runSession(sessionId, entry);
      notice = end === "returned" ? RETURNED_NOTICE : undefined;
      if (end === "expired") sessionId = await this.openLanding(EXPIRED_NOTICE);
    }
  }

  dispose(): void {
    this.view?.dispose();
    this.view = null;
    this.settingsPanel.dispose();
    this.net.close();
  }

  private openLanding(notice?: string): Promise<string> {
    const landing = new LandingScreen(notice).open();
    this.hideBootLoading();
    return landing;
  }

  private async runSession(sessionId: string, entry: SessionEntry): Promise<SessionEnd | null> {
    const session: SessionController = new SessionController(
      this.net,
      sessionId,
      entry,
      (id, pull) => replayRepository.load(id, pull),
      () => toolbar.sync(session.isHost, session.inReplay),
    );
    const replays = new ReplayBrowser(sessionId, replay => session.watchReplay(replay));
    const toolbar = new SessionToolbar({
      onHome: () => session.leave(),
      onOpenReplays: () => replays.open(),
      onExitReplay: () => session.exitReplay(),
    });
    const context: ViewContext = {
      canvas: this.canvas,
      sessionId,
      input: this.input,
      hudLayout: this.hudLayout,
      tour: this.tour,
      settingsPanel: this.settingsPanel,
      onSettingsChange: settings => this.changeSettings(settings),
    };

    let enteredLive = false;
    while (session.endReason === null) {
      const { replay, ended } = session.beginView();
      let view: SessionView;
      if (replay) {
        view = new ReplayView(context, session, replay);
      } else {
        const world = (enteredLive ? this.net.getRenderView(performance.now()) : null) ?? session.entryWorld;
        enteredLive = true;
        view = new LiveView(context, this.net, session, world);
      }
      await view.start();
      this.view = view;
      await ended;
      view.dispose();
      this.view = null;
    }

    session.dispose();
    replays.dispose();
    toolbar.dispose();
    session.releaseSeat();
    return session.endReason;
  }

  private changeSettings(next: Partial<Settings>): void {
    Object.assign(this.settings, next);
    saveSettings(this.settings);
  }

  private hideBootLoading(): void {
    const boot = document.getElementById("yas-boot-loading");
    if (!boot) return;
    boot.classList.add("is-hidden");
    window.setTimeout(() => boot.remove(), BOOT_FADE_MS);
  }
}
