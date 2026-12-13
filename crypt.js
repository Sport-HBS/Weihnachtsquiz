// Verschlüsselung der Fragen (AES-GCM, Schlüssel aus Passwort via PBKDF2)
'use strict';
const Crypt = {
  b64: buf => btoa(String.fromCharCode(...new Uint8Array(buf))),
  unb64: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
  async key(pw, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },
  async encrypt(obj, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.key(pw, salt), new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, salt: this.b64(salt), iv: this.b64(iv), data: this.b64(data) };
  },
  async decrypt(enc, pw) {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.unb64(enc.iv) }, await this.key(pw, this.unb64(enc.salt)), this.unb64(enc.data));
    return JSON.parse(new TextDecoder().decode(data));
  },
};
if (typeof module !== 'undefined') module.exports = Crypt;
