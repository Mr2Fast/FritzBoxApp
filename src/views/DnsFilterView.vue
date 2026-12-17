<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { callBackend } from "../api/backend";
import { useConnectionStore } from "../stores/connection";

type JsonRecord = Record<string, unknown>;

interface DnsFilterSnapshot {
  settings: JsonRecord;
  domains: JsonRecord[];
}

interface FilterListView {
  id: string;
  name: string;
  url: string;
  enabled: boolean | null;
  status: string;
  lastUpdated: string;
}

interface DomainView {
  id: string;
  domain: string;
  action: string;
  enabled: boolean;
  comment: string;
}

const emit = defineEmits<{ (event: "open-connection"): void }>();
const connection = useConnectionStore();
const snapshot = ref<DnsFilterSnapshot | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
const saving = ref(false);
const actionMessage = ref<string | null>(null);
const domainInput = ref("");
const actionInput = ref<"allow" | "deny">("allow");
const commentInput = ref("");
const searchInput = ref("");
const autoUpdateInput = ref(false);
const intervalInput = ref("86400");

function value(record: JsonRecord | null | undefined, key: string): unknown {
  if (!record) return undefined;
  const actualKey = Object.keys(record).find((candidate) => candidate.toLowerCase() === key.toLowerCase());
  return actualKey ? record[actualKey] : undefined;
}

function objectValue(input: unknown): JsonRecord | null {
  return input !== null && typeof input === "object" && !Array.isArray(input)
    ? (input as JsonRecord)
    : null;
}

function arrayValue(input: unknown): unknown[] {
  return Array.isArray(input) ? input : [];
}

function stringValue(input: unknown): string {
  return typeof input === "string" || typeof input === "number" ? String(input) : "";
}

function boolValue(input: unknown): boolean | null {
  if (typeof input === "boolean") return input;
  if (input === 1 || input === "1" || input === "true") return true;
  if (input === 0 || input === "0" || input === "false") return false;
  return null;
}

function normalizedListStatus(input: unknown): string {
  const status = stringValue(input).trim().toLowerCase();
  const labels: Record<string, string> = {
    ok: "Ready",
    ready: "Ready",
    active: "Active",
    success: "Ready",
    updated: "Updated",
    error: "Error",
    failed: "Update failed",
    update_failed: "Update failed",
  };
  return labels[status] || "";
}

function formatUpdatedAt(input: unknown): string {
  const raw = stringValue(input).trim();
  if (!raw) return "Not reported";
  const numeric = Number(raw);
  const date = Number.isFinite(numeric)
    ? new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric)
    : new Date(raw);
  return Number.isNaN(date.getTime())
    ? "Not reported"
    : new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const settings = computed(() => snapshot.value?.settings || {});
const filterEnabled = computed(() => boolValue(value(settings.value, "enabled")));
const automaticUpdate = computed(() => objectValue(value(settings.value, "automaticUpdate")));
const autoUpdateEnabled = computed(() => boolValue(value(automaticUpdate.value, "enabled")));
const updateInterval = computed(() => stringValue(value(automaticUpdate.value, "interval")));

const filterLists = computed<FilterListView[]>(() => {
  const source = value(settings.value, "filterlists") ?? value(settings.value, "filterLists");
  return arrayValue(source).map((raw, index) => {
    const item = objectValue(raw) || {};
    return {
      id: stringValue(value(item, "UID") ?? value(item, "uid")) || String(index),
      name: stringValue(value(item, "name")) || `Filter list ${index + 1}`,
      url: stringValue(value(item, "url")),
      enabled: boolValue(value(item, "enabled")),
      status: normalizedListStatus(value(item, "status") ?? value(item, "state")),
      lastUpdated: formatUpdatedAt(value(item, "lastUpdated") ?? value(item, "lastUpdate")),
    };
  });
});

const domainEntries = computed<DomainView[]>(() =>
  (snapshot.value?.domains || []).map((item) => ({
    id: stringValue(value(item, "UID") ?? value(item, "uid")),
    domain: stringValue(value(item, "domain")),
    action: stringValue(value(item, "action")),
    enabled: boolValue(value(item, "enabled")) !== false,
    comment: stringValue(value(item, "comment")),
  }))
);

const filteredDomains = computed(() => {
  const query = searchInput.value.trim().toLowerCase();
  return domainEntries.value.filter((entry) =>
    !query || `${entry.domain} ${entry.action} ${entry.comment}`.toLowerCase().includes(query)
  );
});

const routerUrl = computed(() => {
  let host = connection.host.trim() || "fritz.box";
  if (!/^https?:\/\//i.test(host)) host = `${connection.useHttps ? "https" : "http"}://${host}`;
  return host.replace(/\/+$/, "");
});

const intervalLabel = computed(() => {
  const labels: Record<string, string> = {
    "0": "Never",
    "28800": "Every 8 hours",
    "86400": "Daily",
    "604800": "Weekly",
    "2592000": "Monthly",
    "8h": "Every 8 hours",
    eightHours: "Every 8 hours",
    daily: "Daily",
    weekly: "Weekly",
    monthly: "Monthly",
    never: "Never",
  };
  return labels[updateInterval.value] || updateInterval.value || "Not reported";
});

async function refresh() {
  loading.value = true;
  error.value = null;
  actionMessage.value = null;
  try {
    snapshot.value = await callBackend<DnsFilterSnapshot>("get_dns_filter");
    autoUpdateInput.value = autoUpdateEnabled.value === true;
    const interval = updateInterval.value;
    if (["0", "28800", "86400", "604800", "2592000"].includes(interval)) {
      intervalInput.value = interval;
    }
  } catch (reason) {
    error.value = String(reason);
  } finally {
    loading.value = false;
  }
}

async function saveAutoUpdate() {
  saving.value = true;
  error.value = null;
  actionMessage.value = null;
  try {
    await callBackend("set_dns_filter_auto_update", {
      enabled: autoUpdateInput.value,
      intervalSeconds: Number(intervalInput.value),
    });
    await refresh();
    actionMessage.value = "Automatic filter list updates were saved.";
  } catch (reason) {
    error.value = String(reason);
  } finally {
    saving.value = false;
  }
}

async function setEnabled(enabled: boolean) {
  saving.value = true;
  error.value = null;
  actionMessage.value = null;
  try {
    await callBackend("set_dns_filter_enabled", { enabled });
    await refresh();
    actionMessage.value = enabled ? "DNS filtering is enabled." : "DNS filtering is disabled.";
  } catch (reason) {
    error.value = String(reason);
  } finally {
    saving.value = false;
  }
}

async function saveDomain() {
  const domain = domainInput.value.trim();
  if (!domain) return;
  saving.value = true;
  error.value = null;
  actionMessage.value = null;
  try {
    await callBackend("upsert_dns_filter_domain", {
      domain,
      action: actionInput.value,
      comment: commentInput.value.trim(),
    });
    domainInput.value = "";
    commentInput.value = "";
    await refresh();
    actionMessage.value = `${domain} was added to the ${actionInput.value === "allow" ? "allow" : "block"} exceptions.`;
  } catch (reason) {
    error.value = String(reason);
  } finally {
    saving.value = false;
  }
}

async function removeDomain(entry: DomainView) {
  if (!entry.id) {
    error.value = "The router did not provide an ID for this exception. Refresh the list and try again.";
    return;
  }
  if (!window.confirm(`Remove the ${entry.action === "deny" ? "block" : "allow"} exception for ${entry.domain}?`)) {
    return;
  }
  saving.value = true;
  error.value = null;
  actionMessage.value = null;
  try {
    await callBackend("remove_dns_filter_domain", { uid: entry.id });
    await refresh();
    actionMessage.value = `The exception for ${entry.domain} was removed.`;
  } catch (reason) {
    error.value = String(reason);
  } finally {
    saving.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <div>
    <header class="view-header">
      <div>
        <h1>DNS ad blocking</h1>
        <p>Manage the FRITZ!Box DNS filter and domain exceptions for your network.</p>
      </div>
      <button type="button" :disabled="loading || saving" @click="refresh">
        {{ loading ? "Refreshing..." : "Refresh" }}
      </button>
    </header>

    <div v-if="error" class="notice error" role="alert">
      <div>{{ error }}</div>
      <div class="notice-actions">
        <button type="button" class="small" @click="emit('open-connection')">Check connection</button>
      </div>
    </div>
    <div v-else-if="actionMessage" class="notice ok" role="status">{{ actionMessage }}</div>

    <p v-if="loading && !snapshot" class="empty-state" role="status">
      Loading DNS filter settings from the FRITZ!Box...
    </p>

    <template v-if="snapshot">
      <section class="panel" aria-labelledby="filter-status-heading">
        <div class="panel-header">
          <h2 id="filter-status-heading">DNS filter</h2>
          <span class="status-tag" :class="filterEnabled ? 'ok' : 'neutral'">
            {{ filterEnabled ? "Enabled" : filterEnabled === false ? "Disabled" : "Status unavailable" }}
          </span>
        </div>
        <p class="field-hint">
          The filter applies to devices that use the FRITZ!Box for DNS. It cannot remove ads served from the same domain as the content.
        </p>
        <div class="actions">
          <button
            v-if="filterEnabled !== null"
            type="button"
            class="primary"
            :disabled="saving"
            @click="setEnabled(!filterEnabled)"
          >
            {{ saving ? "Saving..." : filterEnabled ? "Turn off DNS filtering" : "Turn on DNS filtering" }}
          </button>
          <a class="button-link" :href="routerUrl" target="_blank" rel="noopener noreferrer">
            Open FRITZ!Box settings
          </a>
        </div>
      </section>

      <section class="panel" aria-labelledby="filter-lists-heading">
        <div class="panel-header">
          <h2 id="filter-lists-heading">Filter lists</h2>
          <span class="status-tag neutral">{{ filterLists.length }} configured</span>
        </div>
        <p v-if="filterLists.length === 0" class="empty-state">No filter lists were reported by the router.</p>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Name</th><th>List URL</th><th>Status</th><th>Last updated</th></tr>
            </thead>
            <tbody>
              <tr v-for="list in filterLists" :key="list.id">
                <td>{{ list.name }}</td>
                <td class="break-all">{{ list.url || "Not reported" }}</td>
                <td>
                  <span v-if="list.enabled !== null" class="status-tag" :class="list.enabled ? 'ok' : 'neutral'">
                    {{ list.enabled ? "Enabled" : "Disabled" }}
                  </span>
                  <span v-else>{{ list.status || "Configured" }}</span>
                </td>
                <td>{{ list.lastUpdated }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <form v-if="automaticUpdate" class="dns-update-form" @submit.prevent="saveAutoUpdate">
          <label class="checkbox-row">
            <input v-model="autoUpdateInput" type="checkbox" />
            <span>Update filter lists automatically</span>
          </label>
          <div class="field">
            <label for="dns-update-interval">Update interval</label>
            <select id="dns-update-interval" v-model="intervalInput" :disabled="saving">
              <option value="28800">Every 8 hours</option>
              <option value="86400">Daily</option>
              <option value="604800">Weekly</option>
              <option value="2592000">Monthly</option>
              <option value="0">Never</option>
            </select>
          </div>
          <button type="submit" :disabled="saving">
            {{ saving ? "Saving..." : "Save update settings" }}
          </button>
        </form>
        <dl v-else class="meta-list dns-update-settings">
          <dt>Automatic updates</dt>
          <dd>{{ autoUpdateEnabled === null ? "Not reported" : autoUpdateEnabled ? "On" : "Off" }}</dd>
          <dt>Update interval</dt>
          <dd>{{ intervalLabel }}</dd>
        </dl>
        <p class="field-hint dns-note">
          Add or edit filter lists and run a manual update in the FRITZ!Box settings.
        </p>
      </section>

      <section class="panel" aria-labelledby="domain-exceptions-heading">
        <div class="panel-header">
          <h2 id="domain-exceptions-heading">Domain exceptions</h2>
          <span class="status-tag neutral">{{ domainEntries.length }} configured</span>
        </div>
        <p class="field-hint">
          Exceptions override filter lists. Allow a domain that was blocked by a list, or add a domain to the block list.
        </p>

        <form class="dns-domain-form" @submit.prevent="saveDomain">
          <div class="field">
            <label for="dns-domain">Domain</label>
            <input id="dns-domain" v-model="domainInput" type="text" placeholder="example.com" autocomplete="off" required />
          </div>
          <div class="field">
            <label for="dns-action">Action</label>
            <select id="dns-action" v-model="actionInput">
              <option value="allow">Allow this domain</option>
              <option value="deny">Block this domain</option>
            </select>
          </div>
          <div class="field">
            <label for="dns-comment">Note (optional)</label>
            <input id="dns-comment" v-model="commentInput" type="text" maxlength="100" placeholder="Why this exception is needed" />
          </div>
          <button type="submit" class="primary" :disabled="saving || !domainInput.trim()">
            {{ saving ? "Saving..." : "Save exception" }}
          </button>
        </form>

        <div v-if="domainEntries.length" class="dns-domain-toolbar">
          <input v-model="searchInput" type="search" aria-label="Search domain exceptions" placeholder="Search domains or notes..." />
        </div>
        <p v-if="domainEntries.length === 0" class="empty-state">No domain exceptions have been added.</p>
        <p v-else-if="filteredDomains.length === 0" class="empty-state">No exceptions match this search.</p>
        <div v-else class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Domain</th><th>Action</th><th>Note</th><th></th></tr></thead>
            <tbody>
              <tr v-for="entry in filteredDomains" :key="entry.id || entry.domain">
                <td class="tabular">{{ entry.domain }}</td>
                <td>
                  <span class="status-tag" :class="entry.action === 'deny' ? 'warn' : 'ok'">
                    {{ entry.action === "deny" ? "Blocked" : "Allowed" }}
                  </span>
                </td>
                <td>{{ entry.comment || "—" }}</td>
                <td><button type="button" class="small" :disabled="saving || !entry.id" :title="entry.id ? 'Remove exception' : 'The router did not provide an ID for this exception.'" @click="removeDomain(entry)">Remove</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.dns-update-settings {
  margin-top: 1.1rem;
}
.dns-update-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 0.8rem 1rem;
  margin-top: 1.1rem;
}
.dns-update-form .checkbox-row {
  align-self: center;
  margin-right: auto;
}
.dns-update-form .field {
  min-width: 180px;
}
.dns-note {
  margin: 0.9rem 0 0;
}
.dns-domain-form {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(160px, 0.65fr) minmax(180px, 1fr) auto;
  align-items: end;
  gap: 0.75rem;
  margin: 1rem 0;
}
.dns-domain-toolbar {
  display: flex;
  justify-content: flex-end;
  margin: 0.8rem 0;
}
.dns-domain-toolbar input {
  width: min(100%, 340px);
}
.break-all {
  overflow-wrap: anywhere;
}
.button-link {
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 0.45rem 0.95rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  font-size: 0.9rem;
  font-weight: 600;
  text-decoration: none;
}
.button-link:hover {
  background: var(--surface-subtle);
}
@media (max-width: 760px) {
  .dns-domain-form {
    grid-template-columns: 1fr;
  }
}
</style>
