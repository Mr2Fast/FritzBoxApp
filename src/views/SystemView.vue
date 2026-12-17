<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from "vue";
import { check as checkAppUpdate, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauriRuntime } from "../api/backend";
import { useFritzStore } from "../stores/fritz";
import { formatUptime } from "../utils/format";

const isDesktop = isTauriRuntime();

const emit = defineEmits<{
  (e: "open-connection"): void;
}>();

const fritz = useFritzStore();
const logSearch = ref("");

const appUpdateChecking = ref(false);
const appUpdateInstalling = ref(false);
const appUpdateMessage = ref<string | null>(null);
const appUpdateError = ref<string | null>(null);
const availableAppUpdate = shallowRef<Update | null>(null);

async function runAppUpdateCheck() {
  appUpdateChecking.value = true;
  appUpdateError.value = null;
  appUpdateMessage.value = null;
  availableAppUpdate.value = null;
  try {
    const update = await checkAppUpdate();
    if (update) {
      availableAppUpdate.value = update;
      appUpdateMessage.value = `New app version ${update.version} is available.`;
    } else {
      appUpdateMessage.value = "FritzBoxApp is up to date.";
    }
  } catch (err) {
    const msg = String(err);
    if (msg.includes("pubkey") || msg.includes("<OWNER>") || msg.includes("base64")) {
      appUpdateError.value =
        "The auto-updater still has placeholder settings. Enter your GitHub repository and Tauri public key in src-tauri/tauri.conf.json.";
    } else {
      appUpdateError.value = `App update check failed: ${msg}`;
    }
  } finally {
    appUpdateChecking.value = false;
  }
}

async function installAppUpdate() {
  const update = availableAppUpdate.value;
  if (!update) return;
  appUpdateInstalling.value = true;
  appUpdateError.value = null;
  appUpdateMessage.value = `Downloading version ${update.version}...`;
  try {
    let downloaded = 0;
    let contentLength = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        contentLength = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        if (contentLength > 0) {
          const pct = Math.min(100, Math.round((downloaded / contentLength) * 100));
          appUpdateMessage.value = `Downloading version ${update.version} (${pct}%)...`;
        }
      } else if (event.event === "Finished") {
        appUpdateMessage.value = "Download complete — installing update...";
      }
    });
    await relaunch();
  } catch (err) {
    appUpdateMessage.value = null;
    appUpdateError.value = `Installation failed: ${String(err)}`;
  } finally {
    appUpdateInstalling.value = false;
  }
}

onMounted(() => {
  if (!fritz.system && !fritz.systemLoading) {
    fritz.fetchSystem();
  }
  if (fritz.deviceLog.length === 0 && !fritz.deviceLogLoading) {
    fritz.fetchDeviceLog();
  }
});

const filteredLog = computed(() => {
  const q = logSearch.value.trim().toLowerCase();
  if (!q) return fritz.deviceLog;
  return fritz.deviceLog.filter(
    (entry) =>
      entry.message.toLowerCase().includes(q) ||
      entry.timestamp.toLowerCase().includes(q)
  );
});

function refreshAll() {
  fritz.fetchSystem();
  fritz.fetchDeviceLog();
}
</script>

<template>
  <div>
    <header class="view-header">
      <div>
        <h1>System, updates & events</h1>
        <p>Device information, FRITZ!OS update check, and system event log.</p>
      </div>
      <button
        type="button"
        :disabled="fritz.systemLoading || fritz.deviceLogLoading"
        @click="refreshAll"
      >
        {{ fritz.systemLoading ? "Checking..." : "Refresh" }}
      </button>
    </header>

    <div v-if="fritz.systemError" class="notice error" role="alert">
      <div>Could not load system data: {{ fritz.systemError }}</div>
      <div class="notice-actions">
        <button type="button" class="small" @click="emit('open-connection')">
          Check connection
        </button>
      </div>
    </div>

    <p v-if="fritz.systemLoading && !fritz.system" class="empty-state" role="status">
      Loading system and update status from the FRITZ!Box...
    </p>

    <template v-if="fritz.system">
      <section class="panel" aria-labelledby="update-heading">
        <div class="panel-header">
          <h2 id="update-heading">FRITZ!OS update status</h2>
          <span
            class="status-tag"
            :class="fritz.system.updateInfo.upgradeAvailable ? 'warn' : 'ok'"
          >
            {{
              fritz.system.updateInfo.upgradeAvailable
                ? "Update available"
                : "Up to date"
            }}
          </span>
        </div>

        <dl class="meta-list">
          <dt>Installed version</dt>
          <dd class="tabular">{{ fritz.system.deviceInfo.softwareVersion }}</dd>

          <template v-if="fritz.system.updateInfo.upgradeAvailable">
            <dt>Available version</dt>
            <dd class="tabular">
              {{ fritz.system.updateInfo.availableVersion || "New version reported" }}
            </dd>
          </template>

          <template v-if="fritz.system.updateInfo.updateState">
            <dt>Update status</dt>
            <dd>{{ fritz.system.updateInfo.updateState }}</dd>
          </template>

          <template v-if="fritz.system.updateInfo.infoUrl">
            <dt>Release notes</dt>
            <dd>{{ fritz.system.updateInfo.infoUrl }}</dd>
          </template>
        </dl>
      </section>

      <section class="panel" aria-labelledby="device-heading">
        <h2 id="device-heading">FRITZ!Box information</h2>
        <dl class="meta-list">
          <dt>Model</dt>
          <dd>{{ fritz.system.deviceInfo.modelName }}</dd>

          <dt>Uptime</dt>
          <dd class="tabular">{{ formatUptime(fritz.system.deviceInfo.uptimeSeconds) }}</dd>

          <dt>Serial number</dt>
          <dd class="tabular">
            {{ fritz.system.deviceInfo.serialNumber || "Not reported" }}
          </dd>
        </dl>
      </section>
    </template>

    <!-- App Auto-Updater (Desktop only) -->
    <section v-if="isDesktop" class="panel" aria-labelledby="app-update-heading">
      <div class="panel-header">
        <h2 id="app-update-heading">FritzBoxApp updates (auto-updater)</h2>
        <div class="actions">
          <button
            type="button"
            class="small"
            :disabled="appUpdateChecking || appUpdateInstalling"
            @click="runAppUpdateCheck"
          >
            {{ appUpdateChecking ? "Checking..." : "Check for app updates" }}
          </button>
          <button
            v-if="availableAppUpdate"
            type="button"
            class="small primary"
            :disabled="appUpdateInstalling"
            @click="installAppUpdate"
          >
            {{
              appUpdateInstalling
                ? "Installing and restarting..."
                : `Install version ${availableAppUpdate.version}`
            }}
          </button>
        </div>
      </div>

      <div v-if="appUpdateError" class="notice error" role="alert" style="margin-bottom: 0">
        {{ appUpdateError }}
      </div>

      <div v-else-if="appUpdateMessage" class="notice ok" role="status" style="margin-bottom: 0">
        {{ appUpdateMessage }}
      </div>

      <p v-else class="empty-state">
        Checks GitHub Releases for signed FritzBoxApp updates. You can choose when to install them.
      </p>
    </section>

    <!-- Event Log -->
    <section class="panel" aria-labelledby="log-heading">
      <div class="panel-header">
        <h2 id="log-heading">Event log ({{ filteredLog.length }})</h2>
      </div>

      <div v-if="fritz.deviceLogError" class="notice error" role="alert">
        Could not load event log: {{ fritz.deviceLogError }}
      </div>

      <div class="toolbar">
        <input
          v-model="logSearch"
          type="search"
          aria-label="Search event log"
          placeholder="Filter by keyword or time (e.g. Wi-Fi, DSL, login)..."
        />
      </div>

      <p
        v-if="fritz.deviceLogLoading && fritz.deviceLog.length === 0"
        class="empty-state"
        role="status"
      >
        Loading event log from the FRITZ!Box...
      </p>

      <p v-else-if="filteredLog.length === 0" class="empty-state">
        No matching event log entries found.
      </p>

      <div v-else class="log-list">
        <div v-for="(entry, idx) in filteredLog" :key="idx" class="log-row">
          <span class="log-time tabular">{{ entry.timestamp || "-" }}</span>
          <span class="log-msg">{{ entry.message }}</span>
        </div>
      </div>
    </section>
  </div>
</template>
