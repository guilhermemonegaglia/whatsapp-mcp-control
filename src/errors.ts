export const startupHelp = {
 SESSION_REQUIRED: 'Sessão sem identidade vinculada. Execute node dist/cli.js pair no terminal do operador.',
 OWNER_LOCKED: 'Diretório ocupado por outra instância. Encerre o outro processo. Não apague owner.db: o bloqueio é liberado pelo sistema ao encerrar.',
 LEGACY_OWNER_LOCK: 'Encontrado owner.lock da versão antiga. Pare todas as instâncias antigas; somente após confirmar que não estão ativas, remova esse arquivo legado. Não apague banco ou sessão.',
 MODE_REQUIRED: 'Este comando exige WA_MODE=real.',
 TERMINAL_REQUIRED: 'Pareamento e aprovação exigem terminal interativo do operador.',
 PASSWORD_TERMINAL_REQUIRED: 'Crie a senha em um terminal interativo com npm.cmd run panel:password.',
 PASSWORD_TOO_SHORT: 'Use pelo menos 10 caracteres, incluindo uma letra minúscula, uma maiúscula e um caractere especial. Execute npm.cmd run panel:password para criar uma senha.',
 PASSWORD_TOO_LONG: 'Use uma senha com no máximo 256 caracteres.',
 PASSWORD_WHITESPACE: 'Não use espaços no início/fim, quebras de linha ou caracteres nulos na senha.',
 PASSWORD_LOWERCASE: 'A senha precisa conter pelo menos uma letra minúscula.',
 PASSWORD_UPPERCASE: 'A senha precisa conter pelo menos uma letra maiúscula.',
 PASSWORD_SPECIAL: 'A senha precisa conter pelo menos um caractere especial, como !, @ ou #. Espaço e número não contam como caractere especial.',
 PASSWORD_MISMATCH: 'As duas senhas digitadas são diferentes. Nada foi alterado; execute npm.cmd run panel:password novamente.',
 PASSWORD_EXISTS: 'O arquivo de senha já existe e foi preservado. Use a senha configurada para entrar; não é necessário criar outra.',
 PANEL_PASSWORD_MISSING: 'Arquivo de senha do painel não encontrado. Execute npm.cmd run panel:password antes de npm.cmd run panel. Confira WA_PANEL_PASSWORD_FILE se usa um caminho personalizado.',
 HISTORY_ANCHOR_REQUIRED: 'Receba uma mensagem nova nesta conversa com o listen atualizado e autorizado; ela será a referência para buscar mensagens anteriores.',
 HISTORY_PENDING: 'Já existe uma consulta de histórico em andamento nesta conversa. Consulte seu estado ou aguarde o prazo de 60 segundos.',
 CONNECTION_REQUIRED: 'Conexão indisponível. Conecte o WhatsApp antes desta operação.',
 REQUEST_CONFLICT: 'request_id já utilizado com outro conteúdo ou destinatário. Confira a solicitação original; não gere nova chave para repetir um envio de resultado desconhecido.',
 INVALID_INPUT: 'Configuração ou comando inválido. Confira WA_MODE, WA_DATA_DIR e os argumentos no README.',
 FILE_PERMISSION: 'Sem permissão para acessar o diretório de dados. Confira as permissões da pasta.',
 RESTORE_FAILED: 'Não foi possível aplicar a importação. Nenhuma conexão foi iniciada. Preserve store.db e a pasta restore, incluindo a cópia before-import, para diagnóstico. Não apague banco, sessão ou owner.db.',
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
