// Recreates the reported [bo]gemini-3.8-flash-1 response shape with synthetic explanation text.
export const emptyWorldResponse = {
  worldCommands: [], taskCommands: [], eventCommands: [], visibleHooks: [], unresolved: [],
};
export const geminiWorldResponse = `<说明>本轮没有需要更新的场外记录。\n<命令>\n${JSON.stringify(emptyWorldResponse, null, 2)}`;
