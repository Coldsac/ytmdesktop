import { nativeImage, type NativeImage, type ThumbarButton } from "electron";
import log from "electron-log";
import { getControlsIconPath } from "../../util";
import Service from "../service";
import { StoreSchema } from "~shared/store/schema";
import ConfigStore from "../configstore";
import AppWindowManager from "../windowmanager";
import { DependencyConstructor } from "~shared/types";
import { VideoState } from "~shared/playerstatestore/types";
import PlayerStateStore from "../playerstatestore";
import ProtectedAPIManager from "../protectedapimanager";

export default class TaskbarManager extends Service {
  public static override readonly dependencies: DependencyConstructor<Service>[] = [ConfigStore, AppWindowManager, ProtectedAPIManager, PlayerStateStore];

  private _initialized = false;
  private lastButtonKey = "";
  private previousIcon?: NativeImage;
  private playIcon?: NativeImage;
  private pauseIcon?: NativeImage;
  private nextIcon?: NativeImage;

  public get initialized() {
    return this._initialized;
  }

  public override onPreInitialized(): void {}
  public onInitialized() {
    if (this._initialized) throw new Error("TaskbarManager is already initialized!");
    this._initialized = true;

    log.info("TaskbarManager initialized");
  }
  public override onPostInitialized(): void {
    const configStore = this.getDependency(ConfigStore);
    const playerStateStore = this.getDependency(PlayerStateStore);

    playerStateStore.on("state-changed", () => this.reconcileTaskbar());
    playerStateStore.on("progress-changed", () => this.reconcileTaskbarProgress());
    configStore.onDidChange("playback", state => this.reconcileTaskbar(state));

    this.reconcileTaskbar();
  }
  public override onTerminated(): void {}

  private controlIcons() {
    this.previousIcon ??= nativeImage.createFromPath(getControlsIconPath("play-previous-button.png"));
    this.playIcon ??= nativeImage.createFromPath(getControlsIconPath("play-button.png"));
    this.pauseIcon ??= nativeImage.createFromPath(getControlsIconPath("pause-button.png"));
    this.nextIcon ??= nativeImage.createFromPath(getControlsIconPath("play-next-button.png"));
    return {
      previous: this.previousIcon,
      play: this.playIcon,
      pause: this.pauseIcon,
      next: this.nextIcon
    };
  }

  public reconcileTaskbar(state?: StoreSchema["playback"]) {
    const windowManager = this.getDependency(AppWindowManager);
    if (windowManager.hasWindow("Main")) {
      const mainWindow = windowManager.getWindow("Main");

      const playerStateStore = this.getDependency(PlayerStateStore);

      const playerState = playerStateStore.getState();
      const hasVideo = !!playerState.videoDetails;
      const isPlaying = playerState.trackState === VideoState.Playing;
      const buttonKey = `${hasVideo}:${isPlaying}`;

      if (buttonKey !== this.lastButtonKey) {
        this.lastButtonKey = buttonKey;
        const taskbarFlags: ThumbarButton["flags"] = [];
        if (!hasVideo) {
          taskbarFlags.push("disabled");
        }

        const icons = this.controlIcons();
        const protectedApiManager = this.getDependency(ProtectedAPIManager);
        log.info(`Taskbar thumb buttons rebuilt for ${buttonKey}`);
        mainWindow.setThumbarButtons([
          {
            tooltip: "Previous",
            icon: icons.previous,
            flags: taskbarFlags,
            async click() {
              const remoteControlApi = protectedApiManager.createOrGetAPI("RemoteControl");
              remoteControlApi.postMessage("execute", "previous");
            }
          },
          {
            tooltip: "Play/Pause",
            icon: isPlaying ? icons.pause : icons.play,
            flags: taskbarFlags,
            async click() {
              const remoteControlApi = protectedApiManager.createOrGetAPI("RemoteControl");
              remoteControlApi.postMessage("execute", "playPause");
            }
          },
          {
            tooltip: "Next",
            icon: icons.next,
            flags: taskbarFlags,
            async click() {
              const remoteControlApi = protectedApiManager.createOrGetAPI("RemoteControl");
              remoteControlApi.postMessage("execute", "next");
            }
          }
        ]);
      }

      this.updateProgressBar(state);
    }
  }

  public reconcileTaskbarProgress() {
    this.updateProgressBar();
  }

  private updateProgressBar(state?: StoreSchema["playback"]) {
    const windowManager = this.getDependency(AppWindowManager);
    if (!windowManager.hasWindow("Main")) return;

    const mainWindow = windowManager.getWindow("Main");
    const playerState = this.getDependency(PlayerStateStore).getState();
    const hasVideo = !!playerState.videoDetails;
    const isPlaying = playerState.trackState === VideoState.Playing;

    let progressInTaskbar = false;
    if (!state) {
      const configStore = this.getDependency(ConfigStore);
      progressInTaskbar = configStore.get("playback.progressInTaskbar");
    } else {
      progressInTaskbar = state.progressInTaskbar;
    }

    if (progressInTaskbar && playerState.videoDetails) {
      mainWindow.setProgressBar(hasVideo ? playerState.videoProgress / playerState.videoDetails.durationSeconds : -1, {
        mode: isPlaying ? "normal" : "paused"
      });
    } else {
      mainWindow.setProgressBar(-1);
    }
  }
}
