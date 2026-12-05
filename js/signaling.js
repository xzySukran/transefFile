// Jalur sinyal lewat broker MQTT publik (tanpa akun, tanpa database):
// kehadiran perangkat di ruang + pesan offer/answer/reject WebRTC.
// Isi file TIDAK lewat sini; file dikirim langsung lewat WebRTC.

const NS = 'kirimfileapp-v1';
const BROKER = 'wss://broker.hivemq.com:8884/mqtt';

export function createSignaling({ id, profile, onPresence, onSignal, onReconnect }) {
  const client = globalThis.mqtt.connect(BROKER, { clientId: `kfa_${id}`, clean: true, reconnectPeriod: 2000, connectTimeout: 10_000 });
  const topics = room => [`${NS}/${room}/presence/+`, `${NS}/${room}/to/${id}/+`];
  const publish = (topic, data, qos = 0) => client.publish(topic, data == null ? '' : JSON.stringify(data), { qos });
  let room = null;

  const announce = () => room && client.connected
    && publish(`${NS}/${room}/presence/${id}`, { id, ...profile() });

  client.on('connect', () => { if (room) client.subscribe(topics(room), { qos: 1 }); announce(); });
  client.on('reconnect', onReconnect);
  client.on('message', (topic, payload) => {
    // NS/room/presence/<perangkat>  atau  NS/room/to/<aku>/<jenis>
    const [, from, kind, a, b] = topic.split('/');
    if (from !== room) return;
    try {
      const text = String(payload);
      const data = text ? JSON.parse(text) : null;
      if (kind === 'presence' && a !== id) onPresence(a, data);
      if (kind === 'to') onSignal(b, data);
    } catch { /* pesan rusak dari pihak lain: abaikan */ }
  });

  const leave = () => {
    if (!room) return;
    publish(`${NS}/${room}/presence/${id}`, null);
    client.unsubscribe(topics(room));
  };

  return {
    announce,
    leave,
    join(next) {
      leave();
      room = next;
      if (client.connected) client.subscribe(topics(room), { qos: 1 });
      announce();
    },
    // QoS 1: broker mengulang kiriman sampai diterima, jadi offer/answer/ice tidak hilang di jalan.
    send: (to, kind, data) => publish(`${NS}/${room}/to/${to}/${kind}`, { ...data, from: id, fromName: profile().name }, 1),
  };
}
