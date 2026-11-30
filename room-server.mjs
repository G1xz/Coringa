import { createRoomServer } from './lib/room-server.mjs';
import { openTeam } from './lib/team.mjs';
import { driveClips } from './lib/drive-clips.mjs';
const port = Number(process.env.PORT || 3210);
const team = process.env.CORINGA_TEAM_FILE ? openTeam(process.env.CORINGA_TEAM_FILE) : undefined;
if (process.argv[2] === 'create-admin') {
  if (!team) throw new Error('Configure CORINGA_TEAM_FILE.');
  const [user, name] = process.argv.slice(3);
  let password = '';
  for await (const chunk of process.stdin) password += chunk;
  await team.create({ user, name, password: password.trimEnd(), admin: true });
} else {
  const { CORINGA_GOOGLE_CLIENT_ID: clientId, CORINGA_GOOGLE_CLIENT_SECRET: clientSecret,
    CORINGA_GOOGLE_REFRESH_TOKEN: refreshToken, CORINGA_GOOGLE_FOLDER_ID: folderId } = process.env;
  const clips = team && clientId && clientSecret && refreshToken ? driveClips({ clientId, clientSecret, refreshToken, folderId }) : undefined;
  createRoomServer({ team, clips, primaryServer: process.env.CORINGA_PRIMARY_SERVER }).listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Coringa pronto na porta ${port}.`));
}
