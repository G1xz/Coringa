import { createRoomServer } from './lib/room-server.mjs';
const port = Number(process.env.PORT || 3210);
createRoomServer().listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Servidor de placar pronto na porta ${port}. Somente apelidos e contagens são recebidos.`));
