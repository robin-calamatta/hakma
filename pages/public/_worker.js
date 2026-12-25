// Gives Hakma its own address. Everything is handed to the hakma Worker, accounts and cloud saves included.
export default { fetch: (request, env) => env.GAME.fetch(request) };
