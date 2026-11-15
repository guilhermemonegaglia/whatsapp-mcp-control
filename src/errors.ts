export const startupHelp = {
 SESSION_REQUIRED: 'Sessão sem identidade vinculada. Execute node dist/cli.js pair no terminal do operador.',
 OWNER_LOCKED: 'Diretório ocupado. Encerre o outro processo deste projeto. Só remova owner.lock após confirmar que ele não está ativo.',
 MODE_REQUIRED: 'Este comando exige WA_MODE=real.',
 TERMINAL_REQUIRED: 'Pareamento exige terminal interativo do operador.',
 INVALID_INPUT: 'Configuração ou comando inválido. Confira WA_MODE, WA_DATA_DIR e os argumentos no README.',
 FILE_PERMISSION: 'Sem permissão para acessar o diretório de dados. Confira as permissões da pasta.',
 UNEXPECTED: 'Falha inesperada de inicialização. Consulte o diagnóstico no README; não apague a sessão.'
} as const;
export class StartupError extends Error {
 constructor(public readonly code: keyof typeof startupHelp) { super(startupHelp[code]); }
}
export function startupDiagnostic(error:unknown) {
 const name = error instanceof Error ? error.name : '';
 const fsCode = typeof error==='object'&&error!==null&&'code' in error ? error.code : undefined;
 const code = error instanceof StartupError ? error.code : name==='ZodError' ? 'INVALID_INPUT' : fsCode==='EACCES'||fsCode==='EPERM' ? 'FILE_PERMISSION' : 'UNEXPECTED';
 return {level:'error',event:'startup_failed',code,help:startupHelp[code]};
}
