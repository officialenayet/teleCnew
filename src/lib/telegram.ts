import { Buffer } from 'buffer';
import { Api, TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { CustomFile } from 'telegram/client/uploads';
import { NewMessage, NewMessageEvent } from 'telegram/events';
import JSZip from 'jszip';

export const STORAGE_TITLE = 'TeleCloud Storage';
export const CHUNK_LIMIT = 512 * 1024 * 1024; // 512 MB chunks in browser to prevent RAM lag
export const PART_PREFIX = '#TC_PART:';

export const FOLDER_COLORS = [
  0xff2aabee,
  0xff10b981,
  0xfff59e0b,
  0xff8b5cf6,
  0xffec4899,
  0xffef4444,
  0xff06b6d4,
  0xff6366f1,
  0xff141413,
];

export type AuthStep = 'LOADING' | 'PHONE' | 'CODE' | 'PASSWORD' | 'READY';

export interface CloudEntry {
  msgId: number;
  topic: string;
  name: string;
  size: number;
  mime: string;
  date: number;
  parts: number[];
}

export interface MeInfo {
  name: string;
  username: string;
  phone: string;
}

export interface UploadItem {
  id: string;
  name: string;
  topic: string;
  file: File;
  totalBytes: number;
  uploadedBytes: number;
  status: 'WAITING' | 'UPLOADING' | 'PAUSED' | 'DONE' | 'FAILED';
  error?: string;
}

export function friendlyAuthError(err: any): string {
  const raw = String(err?.errorMessage || err?.message || err || 'Unknown error');
  const fw = raw.match(/FLOOD_WAIT_(\d+)/i);
  if (fw) return `Too many attempts. Please wait ${fw[1]} seconds and try again.`;
  if (raw.includes('PHONE_CODE_INVALID')) return 'Invalid verification code. Please check and try again.';
  if (raw.includes('PHONE_CODE_EXPIRED')) return 'Verification code expired. Please request a new code.';
  if (raw.includes('PASSWORD_HASH_INVALID')) return 'Incorrect 2FA password. Please try again.';
  if (raw.includes('PHONE_NUMBER_INVALID')) return 'Invalid phone number. Include your country code (e.g. +880...).';
  return raw;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
    mp4: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime', webm: 'video/webm',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg',
    pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

export class TeleCloudWebClient {
  client: TelegramClient | null = null;
  storageChat: Api.Channel | null = null;
  topicMap = new Map<string, number>(); // folderPath -> topicId
  topicIdToName = new Map<number, string>();

  private phone = '';
  private phoneCodeHash = '';
  private abortCurrentUpload = false;

  getSavedApi(): { apiId: number; apiHash: string } {
    const envId = Number(import.meta.env.VITE_TG_API_ID || 0);
    const envHash = String(import.meta.env.VITE_TG_API_HASH || '');
    const savedId = Number(localStorage.getItem('telecloud_api_id') || 0);
    const savedHash = localStorage.getItem('telecloud_api_hash') || '';
    return {
      apiId: savedId || envId,
      apiHash: savedHash || envHash,
    };
  }

  saveApi(apiId: number, apiHash: string) {
    localStorage.setItem('telecloud_api_id', String(apiId));
    localStorage.setItem('telecloud_api_hash', apiHash.trim());
  }

  async initExistingSession(): Promise<AuthStep> {
    const { apiId, apiHash } = this.getSavedApi();
    const sessionStr = localStorage.getItem('telecloud_session') || '';
    if (!apiId || !apiHash || !sessionStr) return 'PHONE';
    const cl = new TelegramClient(new StringSession(sessionStr), apiId, apiHash, {
      connectionRetries: 5,
      useWSS: true,
    });
    await cl.connect();
    const authed = await cl.checkAuthorization();
    if (!authed) {
      await cl.disconnect();
      return 'PHONE';
    }
    this.client = cl;
    return 'READY';
  }

  async sendPhone(phone: string, apiId?: number, apiHash?: string): Promise<{ step: AuthStep; timeout: number }> {
    if (apiId && apiHash) this.saveApi(apiId, apiHash);
    const creds = this.getSavedApi();
    if (!creds.apiId || !creds.apiHash) {
      throw new Error('Telegram API ID & API Hash required.');
    }
    this.phone = phone.trim();
    if (!this.client) {
      this.client = new TelegramClient(new StringSession(''), creds.apiId, creds.apiHash, {
        connectionRetries: 5,
        useWSS: true,
      });
      await this.client.connect();
    }
    const res: any = await this.client.invoke(
      new Api.auth.SendCode({
        phoneNumber: this.phone,
        apiId: creds.apiId,
        apiHash: creds.apiHash,
        settings: new Api.CodeSettings({}),
      }),
    );
    this.phoneCodeHash = res.phoneCodeHash;
    return { step: 'CODE', timeout: res.timeout || 45 };
  }

  async resendCode(): Promise<number> {
    if (!this.client || !this.phone || !this.phoneCodeHash) throw new Error('Restart login first.');
    const res: any = await this.client.invoke(
      new Api.auth.ResendCode({
        phoneNumber: this.phone,
        phoneCodeHash: this.phoneCodeHash,
      }),
    );
    this.phoneCodeHash = res.phoneCodeHash || this.phoneCodeHash;
    return res.timeout || 45;
  }

  async verifyCode(code: string): Promise<AuthStep> {
    if (!this.client) throw new Error('Not connected');
    try {
      await this.client.invoke(
        new Api.auth.SignIn({
          phoneNumber: this.phone,
          phoneCodeHash: this.phoneCodeHash,
          phoneCode: code.trim(),
        }),
      );
      localStorage.setItem('telecloud_session', String(this.client.session.save()));
      return 'READY';
    } catch (e: any) {
      if (String(e?.errorMessage || e?.message || '').includes('SESSION_PASSWORD_NEEDED')) {
        return 'PASSWORD';
      }
      throw e;
    }
  }

  async verifyPassword(password: string): Promise<AuthStep> {
    if (!this.client) throw new Error('Not connected');
    await this.client.signInWithPassword(
      {
        apiId: this.getSavedApi().apiId,
        apiHash: this.getSavedApi().apiHash,
      },
      {
        password: async () => password,
        onError: (err) => {
          throw err;
        },
      },
    );
    localStorage.setItem('telecloud_session', String(this.client.session.save()));
    return 'READY';
  }

  async logout() {
    try {
      await this.client?.invoke(new Api.auth.LogOut());
    } catch {
      // ignore
    }
    localStorage.removeItem('telecloud_session');
    localStorage.removeItem('telecloud_folders');
    localStorage.removeItem('telecloud_colors');
    localStorage.removeItem('telecloud_starred');
    this.topicMap.clear();
    this.topicIdToName.clear();
    this.client = null;
    this.storageChat = null;
  }

  async getMe(): Promise<MeInfo> {
    if (!this.client) throw new Error('Not connected');
    const me = (await this.client.getMe()) as Api.User;
    const name = [me.firstName, me.lastName].filter(Boolean).join(' ') || 'Telegram User';
    return {
      name,
      username: me.username || '',
      phone: me.phone || '',
    };
  }

  async ensureStorageGroup(): Promise<Api.Channel> {
    if (this.storageChat) return this.storageChat;
    if (!this.client) throw new Error('Not connected');

    const dialogs = await this.client.getDialogs({ limit: 150 });
    const found = dialogs.find(
      (d) => d.title === STORAGE_TITLE && d.entity instanceof Api.Channel && !d.entity.broadcast,
    );
    if (found?.entity && found.entity instanceof Api.Channel) {
      if (!found.entity.forum) {
        await this.client.invoke(new Api.channels.ToggleForum({ channel: found.entity, enabled: true }));
      }
      this.storageChat = found.entity;
      return found.entity;
    }

    const res: any = await this.client.invoke(
      new Api.channels.CreateChannel({
        title: STORAGE_TITLE,
        about: 'TeleCloud private cloud storage',
        megagroup: true,
        forum: true,
      }),
    );
    const ch = (res.chats || []).find((c: any) => c instanceof Api.Channel);
    if (!ch) throw new Error('Could not create TeleCloud Storage group');
    this.storageChat = ch;
    return ch;
  }

  async restoreAll(): Promise<{ entries: CloudEntry[]; folders: string[] }> {
    const chat = await this.ensureStorageGroup();
    if (!this.client) throw new Error('Not connected');

    this.topicMap.clear();
    this.topicIdToName.clear();
    const recoveredFolders = new Set<string>();

    try {
      const topicsRes: any = await this.client.invoke(
        new Api.channels.GetForumTopics({
          channel: chat,
          offsetDate: 0,
          offsetId: 0,
          offsetTopic: 0,
          limit: 100,
        }),
      );
      for (const t of topicsRes.topics || []) {
        if (t.title && t.title !== 'General') {
          this.topicMap.set(t.title, t.id);
          this.topicIdToName.set(t.id, t.title);
          recoveredFolders.add(t.title);
        }
      }
    } catch {
      // ignore if topics empty
    }

    const partGroups = new Map<string, { folder: string; name: string; totalBytes: number; parts: { idx: number; msg: Api.Message }[] }>();
    const entries: CloudEntry[] = [];

    const messages = await this.client.getMessages(chat, { limit: 500 });
    for (const m of messages) {
      if (!(m instanceof Api.Message)) continue;
      if (!m.document) continue;

      const caption = m.message || '';
      const lines = caption.split('\n');
      const capFolder = lines.find((l) => l.startsWith('📁 '))?.slice(2).trim() || '';
      const partLine = lines.find((l) => l.startsWith(PART_PREFIX));

      const replyTop = (m.replyTo as any)?.replyToTopId || (m.replyTo as any)?.replyToMsgId || 0;
      let folderPath = '';
      if (capFolder) {
        folderPath = capFolder;
      } else if (replyTop && this.topicIdToName.has(replyTop)) {
        folderPath = this.topicIdToName.get(replyTop)!;
      }
      if (folderPath) recoveredFolders.add(folderPath);

      if (partLine) {
        const rest = partLine.slice(PART_PREFIX.length);
        const c1 = rest.indexOf(':');
        const c2 = rest.lastIndexOf(':');
        if (c1 > 0 && c2 > c1) {
          const partIdx = parseInt(rest.slice(0, c1).split('/')[0], 10) || 1;
          const origName = rest.slice(c1 + 1, c2);
          const origSize = parseInt(rest.slice(c2 + 1), 10) || 0;
          const key = `${folderPath}::${origName}::${origSize}`;
          if (!partGroups.has(key)) {
            partGroups.set(key, { folder: folderPath, name: origName, totalBytes: origSize, parts: [] });
          }
          partGroups.get(key)!.parts.push({ idx: partIdx, msg: m });
          continue;
        }
      }

      const fileNameAttr = m.document.attributes?.find(
        (a): a is Api.DocumentAttributeFilename => a instanceof Api.DocumentAttributeFilename,
      );
      const rawFileName = fileNameAttr?.fileName || `file_${m.id}`;
      const fileName = rawFileName.replace(/^\d{13,19}_/, '');
      entries.push({
        msgId: m.id,
        topic: folderPath,
        name: fileName,
        size: Number(m.document.size || 0),
        mime: m.document.mimeType || mimeFromName(fileName),
        date: (m.date || 0) * 1000,
        parts: [],
      });
    }

    for (const grp of partGroups.values()) {
      grp.parts.sort((a, b) => a.idx - b.idx);
      const ids = grp.parts.map((p) => p.msg.id);
      const first = grp.parts[0].msg;
      entries.push({
        msgId: ids[0],
        topic: grp.folder,
        name: grp.name,
        size: grp.totalBytes,
        mime: mimeFromName(grp.name),
        date: (first.date || 0) * 1000,
        parts: ids,
      });
    }

    entries.sort((a, b) => b.date - a.date);
    return { entries, folders: Array.from(recoveredFolders) };
  }

  subscribeRealtime(onSyncNeeded: () => void) {
    if (!this.client) return;
    this.client.addEventHandler((event: NewMessageEvent) => {
      const msg = event.message;
      if (this.storageChat && msg && Number(msg.chatId) === Number(this.storageChat.id)) {
        onSyncNeeded();
      }
    }, new NewMessage({}));
  }

  async ensureTopic(folderPath: string): Promise<number> {
    if (!folderPath) return 0;
    const key = folderPath.slice(0, 128);
    if (this.topicMap.has(key)) return this.topicMap.get(key)!;
    const chat = await this.ensureStorageGroup();
    const res: any = await this.client!.invoke(
      new Api.channels.CreateForumTopic({
        channel: chat,
        title: key,
        iconColor: 0x6fb9f0,
      }),
    );
    const topicId = res?.updates?.find((u: any) => u.id)?.id || res?.id || 0;
    if (topicId) {
      this.topicMap.set(key, topicId);
      this.topicIdToName.set(topicId, key);
    }
    return topicId;
  }

  async renameFolder(oldPath: string, newPath: string) {
    const chat = await this.ensureStorageGroup();
    const tid = this.topicMap.get(oldPath.slice(0, 128));
    if (tid) {
      await this.client!.invoke(
        new Api.channels.EditForumTopic({
          channel: chat,
          topicId: tid,
          title: newPath.slice(0, 128),
        }),
      );
      this.topicMap.delete(oldPath.slice(0, 128));
      this.topicMap.set(newPath.slice(0, 128), tid);
      this.topicIdToName.set(tid, newPath.slice(0, 128));
    }
  }

  async deleteFolders(paths: string[]) {
    const chat = await this.ensureStorageGroup();
    for (const path of paths) {
      const prefix = `${path}/`;
      for (const [k, tid] of Array.from(this.topicMap.entries())) {
        if (k === path.slice(0, 128) || k.startsWith(prefix)) {
          try {
            await this.client!.invoke(new Api.channels.DeleteTopicHistory({ channel: chat, topMsgId: tid }));
          } catch {
            // ignore
          }
          this.topicMap.delete(k);
          this.topicIdToName.delete(tid);
        }
      }
    }
  }

  async deleteFiles(entries: CloudEntry[]) {
    const chat = await this.ensureStorageGroup();
    const ids = entries.flatMap((e) => (e.parts.length > 0 ? e.parts : [e.msgId]));
    for (let i = 0; i < ids.length; i += 100) {
      await this.client!.deleteMessages(chat, ids.slice(i, i + 100), { revoke: true });
    }
  }

  pauseCurrentUpload() {
    this.abortCurrentUpload = true;
  }

  async uploadFile(
    item: UploadItem,
    onProgress: (uploadedBytes: number) => void,
  ): Promise<CloudEntry> {
    this.abortCurrentUpload = false;
    const chat = await this.ensureStorageGroup();
    const topicId = await this.ensureTopic(item.topic);
    const file = item.file;
    const total = file.size;

    const sendBuffer = async (buf: Buffer, name: string, caption: string, baseOffset: number, partTotal: number) => {
      if (this.abortCurrentUpload) throw new Error('PAUSED');
      const custom = new CustomFile(name, buf.length, '', buf);
      const uploaded = await this.client!.uploadFile({
        file: custom,
        workers: 2,
        onProgress: (pct) => {
          onProgress(Math.min(total, baseOffset + Math.round(pct * partTotal)));
        },
      });
      const msg = await this.client!.sendMessage(chat, {
        file: uploaded,
        message: caption,
        replyTo: topicId || undefined,
        forceDocument: true,
      } as any);
      return msg;
    };

    if (total <= CHUNK_LIMIT) {
      const ab = await file.arrayBuffer();
      const cap = item.topic ? `📁 ${item.topic}` : '';
      const sent = await sendBuffer(Buffer.from(ab), item.name, cap, 0, total);
      return {
        msgId: sent.id,
        topic: item.topic,
        name: item.name,
        size: total,
        mime: mimeFromName(item.name),
        date: Date.now(),
        parts: [],
      };
    }

    const totalChunks = Math.ceil(total / CHUNK_LIMIT);
    const partIds: number[] = [];
    let offset = 0;
    for (let idx = 0; idx < totalChunks; idx++) {
      const end = Math.min(total, offset + CHUNK_LIMIT);
      const ab = await file.slice(offset, end).arrayBuffer();
      const tag = `${PART_PREFIX}${idx + 1}/${totalChunks}:${item.name}:${total}`;
      const cap = item.topic ? `📁 ${item.topic}\n${tag}` : tag;
      const sent = await sendBuffer(
        Buffer.from(ab),
        `${item.name}.part${idx + 1}of${totalChunks}`,
        cap,
        offset,
        end - offset,
      );
      partIds.push(sent.id);
      offset = end;
    }

    return {
      msgId: partIds[0],
      topic: item.topic,
      name: item.name,
      size: total,
      mime: mimeFromName(item.name),
      date: Date.now(),
      parts: partIds,
    };
  }

  async downloadEntryToDisk(entry: CloudEntry, onProgress?: (pct: number) => void) {
    const chat = await this.ensureStorageGroup();
    const partIds = entry.parts.length > 0 ? entry.parts : [entry.msgId];
    const msgs = await this.client!.getMessages(chat, { ids: partIds });

    // Stream directly to disk on Chrome/Edge via File System Access API for zero RAM lag
    if ('showSaveFilePicker' in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({ suggestedName: entry.name });
        const writable = await handle.createWritable();
        for (let i = 0; i < msgs.length; i++) {
          const buf = (await this.client!.downloadMedia(msgs[i], {
            progressCallback: (rec, tot) => {
              if (onProgress && tot) {
                const overall = ((i + Number(rec) / Number(tot)) / msgs.length) * 100;
                onProgress(Math.round(overall));
              }
            },
          })) as Buffer;
          await writable.write(new Uint8Array(buf));
        }
        await writable.close();
        return;
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
      }
    }

    // Fallback: Blob download
    const chunks: BlobPart[] = [];
    for (let i = 0; i < msgs.length; i++) {
      const buf = (await this.client!.downloadMedia(msgs[i], {
        progressCallback: (rec, tot) => {
          if (onProgress && tot) {
            onProgress(Math.round(((i + Number(rec) / Number(tot)) / msgs.length) * 100));
          }
        },
      })) as Buffer;
      chunks.push(new Uint8Array(buf) as unknown as BlobPart);
    }
    const blob = new Blob(chunks, { type: entry.mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async fetchPreviewUrl(entry: CloudEntry, onProgress?: (pct: number) => void): Promise<string> {
    const chat = await this.ensureStorageGroup();
    const partIds = entry.parts.length > 0 ? entry.parts : [entry.msgId];
    const msgs = await this.client!.getMessages(chat, { ids: partIds });
    const chunks: BlobPart[] = [];
    for (let i = 0; i < msgs.length; i++) {
      const buf = (await this.client!.downloadMedia(msgs[i], {
        progressCallback: (rec, tot) => {
          if (onProgress && tot) {
            onProgress(Math.round(((i + Number(rec) / Number(tot)) / msgs.length) * 100));
          }
        },
      })) as Buffer;
      chunks.push(new Uint8Array(buf) as unknown as BlobPart);
    }
    const blob = new Blob(chunks, { type: entry.mime || 'application/octet-stream' });
    return URL.createObjectURL(blob);
  }

  async downloadFoldersZip(
    folderPaths: string[],
    entries: CloudEntry[],
    basePrefix: string,
    onStatus: (msg: string) => void,
  ) {
    const targetEntries = entries.filter((e) =>
      folderPaths.some((fp) => e.topic === fp || e.topic.startsWith(`${fp}/`)),
    );
    if (targetEntries.length === 0) throw new Error('Selected folders have no files');

    const chat = await this.ensureStorageGroup();
    const zip = new JSZip();
    for (let i = 0; i < targetEntries.length; i++) {
      const e = targetEntries[i];
      onStatus(`Zipping ${i + 1}/${targetEntries.length}: ${e.name}`);
      const partIds = e.parts.length > 0 ? e.parts : [e.msgId];
      const msgs = await this.client!.getMessages(chat, { ids: partIds });
      const parts: BlobPart[] = [];
      for (const m of msgs) {
        const buf = (await this.client!.downloadMedia(m, {})) as Buffer;
        parts.push(new Uint8Array(buf) as unknown as BlobPart);
      }
      const relTopic = e.topic.startsWith(basePrefix) ? e.topic.slice(basePrefix.length).replace(/^\/+/, '') : e.topic;
      const entryPath = relTopic ? `${relTopic}/${e.name}` : e.name;
      zip.file(entryPath, new Blob(parts));
    }
    onStatus('Generating ZIP archive…');
    const blob = await zip.generateAsync({ type: 'blob' });
    const zipName =
      folderPaths.length === 1
        ? `${folderPaths[0].split('/').pop() || 'folder'}.zip`
        : `TeleCloud_Folders_${Date.now()}.zip`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = zipName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}