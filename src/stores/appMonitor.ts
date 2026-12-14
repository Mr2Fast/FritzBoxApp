import { defineStore } from "pinia";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { callBackend, isTauriRuntime, listenBackend } from "../api/backend";
import type { HistoryRange } from "./fritz";

export interface LiveAppActivity {
  exeKey: string;
  exePath: string;
  appName: string;
  companyName: string | null;
  fileVersion: string | null;
  productVersion: string | null;
  downBytesPerSec: number;
  upBytesPerSec: number;
  activeConnections: number;
}

export interface AppMonitorSnapshot {
  supported: boolean;
  isElevated: boolean;
  etwActive: boolean;
  etwError: string | null;
  totalDownBytesPerSec: number;
  totalUpBytesPerSec: number;
  liveApps: LiveAppActivity[];
  timestampSec: number;
}

export interface AppUsageEntry {
  exeKey: string;
  exePath: string;
  appName: string;
  companyName: string | null;
  fileVersion: string | null;
  productVersion: string | null;
  downBytes: number;
  upBytes: number;
  totalBytes: number;
  firstSeenTs: number;
  lastSeenTs: number;
}

export interface AppUsageBucketPoint {
  timestampSec: number;
  downBytes: number;
  upBytes: number;
}

export interface AppUsageResponse {
  range: HistoryRange;
  totalDownBytes: number;
  totalUpBytes: number;
  apps: AppUsageEntry[];
  timeline: AppUsageBucketPoint[];
}

export interface AppChangeEvent {
  id: number;
  detectedTs: number;
  exeKey: string;
  exePath: string;
  appName: string;
  changeKind: string;
  summary: string;
  oldFileVersion: string | null;
  newFileVersion: string | null;
  oldProductVersion: string | null;
  newProductVersion: string | null;
  oldCompany: string | null;
  newCompany: string | null;
  oldSha256: string | null;
  newSha256: string | null;
  acknowledged: boolean;
}

export interface AppFingerprint {
  exeKey: string;
  exePath: string;
  appName: string;
  companyName: string | null;
  fileDescription: string | null;
  fileVersion: string | null;
  productVersion: string | null;
  fileSize: number;
  modifiedTs: number;
  sha256: string;
  firstSeenTs: number;
  lastSeenTs: number;
}

let unlistenSnapshot: UnlistenFn | null = null;
let unlistenChange: UnlistenFn | null = null;

export const useAppMonitorStore = defineStore("appMonitor", {
  state: () => ({
    snapshot: null as AppMonitorSnapshot | null,
    usageRange: "day" as HistoryRange,
    usageData: null as AppUsageResponse | null,
    usageLoading: false,
    usageError: null as string | null,

    changeEvents: [] as AppChangeEvent[],
    changesLoading: false,
    changesError: null as string | null,

    fingerprints: [] as AppFingerprint[],
    fingerprintsLoading: false,
    fingerprintsError: null as string | null,

    elevating: false,
    elevateError: null as string | null,
  }),

  getters: {
    unacknowledgedCount(state): number {
      return state.changeEvents.filter((ev) => !ev.acknowledged).length;
    },
  },

  actions: {
    async startListeners() {
      if (!isTauriRuntime()) return;

      if (!unlistenSnapshot) {
        unlistenSnapshot = await listenBackend<AppMonitorSnapshot>(
          "app-monitor-snapshot",
          (payload) => {
            this.snapshot = payload;
          }
        );
      }

      if (!unlistenChange) {
        unlistenChange = await listenBackend<AppChangeEvent>(
          "app-change-event",
          (ev) => {
            if (!this.changeEvents.some((item) => item.id === ev.id)) {
              this.changeEvents.unshift(ev);
            }
          }
        );
      }

      await Promise.allSettled([this.fetchSnapshot(), this.fetchChangeEvents()]);
    },

    async fetchSnapshot() {
      if (!isTauriRuntime()) return;
      try {
        this.snapshot = await callBackend<AppMonitorSnapshot>("get_app_monitor_snapshot");
      } catch {
        // Snapshot is best-effort
      }
    },

    async fetchUsage(range?: HistoryRange) {
      if (!isTauriRuntime()) return;
      if (range) {
        this.usageRange = range;
      }
      this.usageLoading = true;
      this.usageError = null;
      try {
        this.usageData = await callBackend<AppUsageResponse>("get_app_usage_history", {
          range: this.usageRange,
        });
      } catch (err) {
        this.usageError = String(err);
      } finally {
        this.usageLoading = false;
      }
    },

    async fetchChangeEvents(limit = 200) {
      if (!isTauriRuntime()) return;
      this.changesLoading = true;
      this.changesError = null;
      try {
        this.changeEvents = await callBackend<AppChangeEvent[]>("get_app_change_events", {
          limit,
        });
      } catch (err) {
        this.changesError = String(err);
      } finally {
        this.changesLoading = false;
      }
    },

    async acknowledgeEvent(id: number) {
      if (!isTauriRuntime()) return;
      try {
        await callBackend("acknowledge_app_change_event", { id });
        const item = this.changeEvents.find((ev) => ev.id === id);
        if (item) {
          item.acknowledged = true;
        }
      } catch (err) {
        this.changesError = String(err);
      }
    },

    async acknowledgeAllEvents() {
      if (!isTauriRuntime()) return;
      try {
        await callBackend("acknowledge_all_app_change_events");
        for (const item of this.changeEvents) {
          item.acknowledged = true;
        }
      } catch (err) {
        this.changesError = String(err);
      }
    },

    async fetchFingerprints() {
      if (!isTauriRuntime()) return;
      this.fingerprintsLoading = true;
      this.fingerprintsError = null;
      try {
        this.fingerprints = await callBackend<AppFingerprint[]>("get_app_fingerprints");
      } catch (err) {
        this.fingerprintsError = String(err);
      } finally {
        this.fingerprintsLoading = false;
      }
    },

    async restartAsAdmin() {
      if (!isTauriRuntime()) return;
      this.elevating = true;
      this.elevateError = null;
      try {
        await callBackend("restart_as_administrator");
      } catch (err) {
        this.elevateError = String(err);
      } finally {
        this.elevating = false;
      }
    },
  },
});
