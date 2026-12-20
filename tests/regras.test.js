// Testes das regras do Firestore (rodam no emulador local, sem tocar no projeto real).
// Uso: npm install && npm run test:regras
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, serverTimestamp, deleteField
} from 'firebase/firestore';

let env;

const DADOS = { numero: '1021', nomeGuerra: 'Novato', curso: 'CFO', turmaId: 't1', pelotao: 'Alfa' };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-siscautela',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') }
  });
});

after(async () => { await env.cleanup(); });

// Cenário base: um admin, um gestor e um usuário ativos.
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { curso: 'CFO', turma: '-', situacao: 'ativo' };
    await setDoc(doc(db, 'turmas', 't1'), { curso: 'CFO', ano: 1, anos: 2, sufixo: '1', proxima: '2027-01', situacao: 'ativa' });
    await setDoc(doc(db, 'turmas', 't9'), { curso: 'CFO', ano: 3, anos: 3, sufixo: '', proxima: null, situacao: 'encerrada' });
    await setDoc(doc(db, 'usuarios', 'uid-admin'), { ...base, numero: '1', nomeGuerra: 'Admin', email: 'admin@x.com', perfil: 'admin' });
    await setDoc(doc(db, 'usuarios', 'uid-gestor'), { ...base, numero: '2', nomeGuerra: 'Gestor', email: 'gestor@x.com', perfil: 'gestor' });
    await setDoc(doc(db, 'usuarios', 'uid-user'), { ...base, numero: '3', nomeGuerra: 'User', email: 'user@x.com', perfil: 'usuario' });
  });
});

const ctx = (uid, email, verificado = true) =>
  env.authenticatedContext(uid, { email, email_verified: verificado }).firestore();
const novato = (verificado = true) => ctx('uid-novo', 'novo@x.com', verificado);
const admin = () => ctx('uid-admin', 'admin@x.com');
const gestor = () => ctx('uid-gestor', 'gestor@x.com');
const user = () => ctx('uid-user', 'user@x.com');

const cadastro = (extra = {}) => ({
  ...DADOS, email: 'novo@x.com', perfil: 'usuario', situacao: 'pendente', criadoEm: serverTimestamp(), ...extra
});
const criarPendente = (db = novato(), extra = {}) => setDoc(doc(db, 'usuarios', 'uid-novo'), cadastro(extra));

// ---- autocadastro ----
test('autocadastro pendente funciona com e-mail confirmado', async () => {
  await assertSucceeds(criarPendente());
});

test('autocadastro exige e-mail confirmado', async () => {
  await assertFails(criarPendente(novato(false)));
});

test('não dá para se cadastrar já ativo ou como gestor', async () => {
  await assertFails(criarPendente(novato(), { situacao: 'ativo' }));
  await assertFails(criarPendente(novato(), { perfil: 'gestor' }));
  await assertFails(criarPendente(novato(), { perfil: 'admin' }));
});

test('não dá para cadastrar outra pessoa ou usar e-mail diferente', async () => {
  await assertFails(setDoc(doc(novato(), 'usuarios', 'uid-outro'), cadastro()));
  await assertFails(criarPendente(novato(), { email: 'outro@x.com' }));
});

test('dados inválidos são recusados', async () => {
  await assertFails(criarPendente(novato(), { numero: '12a' }));
  await assertFails(criarPendente(novato(), { curso: 'XYZ' }));
  await assertFails(criarPendente(novato(), { nomeGuerra: 'A' }));
  await assertFails(criarPendente(novato(), { extra: true }));
});

test('oficial do quadro se cadastra com posto; cadete não informa posto', async () => {
  const oficial = (extra) => { const d = { ...cadastro({ curso: 'OFICIAL', turma: 'Coordenação do CFO', ...extra }) }; delete d.turmaId; delete d.pelotao; return setDoc(doc(novato(), 'usuarios', 'uid-novo'), d); };
  await assertFails(oficial());
  await assertFails(oficial({ posto: 'General' }));
  await assertFails(criarPendente(novato(), { posto: 'Cap' }));
  await assertFails(oficial({ posto: 'Cap' }));
  await assertFails(oficial({ posto: 'Cap', orgao: 'OUTRO' }));
  await assertFails(criarPendente(novato(), { orgao: 'APMG' }));
  await assertSucceeds(oficial({ posto: '2º Sgt', orgao: 'APMG', turma: 'Transporte' }));
});

test('pendente corrige os próprios dados, mas não se aprova', async () => {
  await criarPendente();
  const db = novato();
  await assertSucceeds(updateDoc(doc(db, 'usuarios', 'uid-novo'), { pelotao: 'Bravo' }));
  await assertFails(updateDoc(doc(db, 'usuarios', 'uid-novo'), { situacao: 'ativo' }));
  await assertFails(updateDoc(doc(db, 'usuarios', 'uid-novo'), { perfil: 'admin' }));
});

test('pendente não lê a lista de usuários', async () => {
  await criarPendente();
  await assertFails(getDocs(collection(novato(), 'usuarios')));
  await assertSucceeds(getDoc(doc(novato(), 'usuarios', 'uid-novo')));
});

// ---- gestão ----
const decidir = (db, uidAlvo, quem, situacao, perfil) =>
  updateDoc(doc(db, 'usuarios', uidAlvo), { situacao, perfil, decididoPor: quem, decididoEm: serverTimestamp() });

test('gestor aprova como usuário ou conferente', async () => {
  await criarPendente();
  await assertSucceeds(decidir(gestor(), 'uid-novo', 'uid-gestor', 'ativo', 'conferente'));
});

test('gestor não promove ninguém a gestor ou admin', async () => {
  await criarPendente();
  await assertFails(decidir(gestor(), 'uid-novo', 'uid-gestor', 'ativo', 'gestor'));
  await assertFails(decidir(gestor(), 'uid-novo', 'uid-gestor', 'ativo', 'admin'));
});

test('gestor não mexe em outro gestor nem no admin', async () => {
  await assertFails(decidir(gestor(), 'uid-admin', 'uid-gestor', 'desativado', 'admin'));
});

test('admin aprova como gestor e desativa gestor', async () => {
  await criarPendente();
  await assertSucceeds(decidir(admin(), 'uid-novo', 'uid-admin', 'ativo', 'gestor'));
  await assertSucceeds(decidir(admin(), 'uid-gestor', 'uid-admin', 'desativado', 'gestor'));
});

test('ninguém altera o próprio cadastro pela gestão', async () => {
  await assertFails(decidir(admin(), 'uid-admin', 'uid-admin', 'ativo', 'usuario'));
  await assertFails(decidir(gestor(), 'uid-gestor', 'uid-gestor', 'ativo', 'admin'));
});

test('decisão precisa registrar quem decidiu', async () => {
  await criarPendente();
  await assertFails(decidir(gestor(), 'uid-novo', 'uid-admin', 'ativo', 'usuario'));
});

test('usuário comum não aprova nem lista', async () => {
  await criarPendente();
  await assertFails(decidir(user(), 'uid-novo', 'uid-user', 'ativo', 'usuario'));
  await assertFails(getDocs(collection(user(), 'usuarios')));
});

test('gestor desativado perde os poderes', async () => {
  await criarPendente();
  await env.withSecurityRulesDisabled(async (c) => {
    await updateDoc(doc(c.firestore(), 'usuarios', 'uid-gestor'), { situacao: 'desativado' });
  });
  await assertFails(decidir(gestor(), 'uid-novo', 'uid-gestor', 'ativo', 'usuario'));
});

test('ninguém apaga usuários nem acessa coleções não previstas', async () => {
  await assertFails(deleteDoc(doc(admin(), 'usuarios', 'uid-user')));
  await assertFails(setDoc(doc(admin(), 'qualquer', 'x'), { a: 1 }));
});

// ---- viaturas ----
const viatura = (quem, extra = {}) => ({
  prefixo: '17692', modelo: 'Renault/Master', placa: '', ano: null, combustivel: 'diesel',
  kmAtual: 2749, prioridade: 1, situacao: 'ativa', temRadio: true, usaArla: false, nova: true,
  atualizadoPor: quem, atualizadoEm: serverTimestamp(), ...extra
});

test('gestor cadastra viatura; usuário comum só lê', async () => {
  await assertSucceeds(setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-gestor')));
  await assertSucceeds(getDocs(collection(user(), 'viaturas')));
  await assertFails(setDoc(doc(user(), 'viaturas', 'vtr-99999'), viatura('uid-user', { prefixo: '99999' })));
});

test('pendente não lê viaturas', async () => {
  await criarPendente();
  await assertFails(getDocs(collection(novato(), 'viaturas')));
});

test('viatura inválida é recusada', async () => {
  await assertFails(setDoc(doc(gestor(), 'viaturas', 'vtr-outro'), viatura('uid-gestor')));
  await assertFails(setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-gestor', { situacao: 'xyz' })));
  await assertFails(setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-gestor', { kmAtual: -1 })));
  await assertFails(setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-admin')));
});

test('prefixo não muda e viatura não é apagada', async () => {
  await setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-gestor'));
  await assertSucceeds(setDoc(doc(gestor(), 'viaturas', 'vtr-17692'), viatura('uid-gestor', { placa: 'ABC1D23' })));
  await assertFails(deleteDoc(doc(admin(), 'viaturas', 'vtr-17692')));
});

// ---- cautela e devolução (versão 0.4) ----

const emHoras = (h) => Timestamp.fromMillis(Date.now() + h * 3600e3);

async function prepararViatura(extra = {}) {
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'viaturas', 'vtr-17692'), {
      prefixo: '17692', modelo: 'Renault/Master', placa: '', ano: null, combustivel: 'diesel', kmAtual: 2749,
      prioridade: 1, situacao: 'ativa', temRadio: true, usaArla: false, nova: true, atualizadoPor: 'uid-gestor', ...extra
    });
  });
}

// Mesma gravação que o app faz: contador + cautela + viatura + usuário, juntos
function cautelar(db, uid, seq = 1, extra = {}, extraVtr = {}) {
  const lote = writeBatch(db);
  const id = 'c' + seq;
  lote.set(doc(db, 'contadores', 'cautelas'), { ultimo: seq });
  lote.set(doc(db, 'cautelas', id), {
    seq, numero: 'C-' + String(seq).padStart(4, '0'), vtrId: 'vtr-17692', vtrPrefixo: '17692', userId: uid, userNome: 'Cad. User',
    missao: 'Condução ao HPM', justificativa: null, saida: serverTimestamp(), previsao: emHoras(2), kmSaida: 2749, combSaida: 3,
    divergenciaKm: null, assinaturaSaida: { metodo: 'biometria', em: serverTimestamp() }, situacao: 'aberta', ...extra
  });
  lote.update(doc(db, 'viaturas', 'vtr-17692'), { cautelaAtual: id, kmAtual: extra.kmSaida ?? 2749, combNivel: extra.combSaida ?? 3, atualizadoEm: serverTimestamp(), ...extraVtr });
  lote.update(doc(db, 'usuarios', uid), { cautelaAtual: id });
  return lote.commit();
}

function devolver(db, uid, quem, seq = 1, km = 2790) {
  const lote = writeBatch(db);
  const id = 'c' + seq;
  lote.update(doc(db, 'cautelas', id), {
    situacao: 'encerrada', devolucao: serverTimestamp(), kmRetorno: km, combRetorno: 2,
    assinaturaRetorno: { metodo: 'senha', em: serverTimestamp() }, obs: null, justComb: null, encerradaPor: quem
  });
  lote.update(doc(db, 'viaturas', 'vtr-17692'), { cautelaAtual: null, ultimaCautela: id, kmAtual: km, combNivel: 2, atualizadoEm: serverTimestamp() });
  lote.update(doc(db, 'usuarios', uid), { cautelaAtual: null });
  return lote.commit();
}

test('usuário cautela viatura disponível e devolve', async () => {
  await prepararViatura();
  await assertSucceeds(cautelar(user(), 'uid-user'));
  await assertSucceeds(devolver(user(), 'uid-user', 'uid-user'));
});

test('não cautela viatura já cautelada nem duas ao mesmo tempo', async () => {
  await prepararViatura();
  await cautelar(user(), 'uid-user');
  await assertFails(cautelar(gestor(), 'uid-gestor', 2));
});

test('não cautela viatura em manutenção', async () => {
  await prepararViatura({ situacao: 'manutencao' });
  await assertFails(cautelar(user(), 'uid-user'));
});

test('não cautela em nome de outro nem pula o número', async () => {
  await prepararViatura();
  await assertFails(cautelar(user(), 'uid-gestor'));
  await assertFails(cautelar(user(), 'uid-user', 5));
});

test('previsão de retorno precisa ser futura e em até 24 h', async () => {
  await prepararViatura();
  await assertFails(cautelar(user(), 'uid-user', 1, { previsao: emHoras(-1) }));
  await assertFails(cautelar(user(), 'uid-user', 1, { previsao: emHoras(30) }));
});

test('campos da ponte do Drive não podem vir do app', async () => {
  await prepararViatura();
  await assertFails(cautelar(user(), 'uid-user', 1, { arquivos: { retirada: {} } }));
});

test('KM de devolução não pode ser menor que o de saída', async () => {
  await prepararViatura();
  await cautelar(user(), 'uid-user');
  await assertFails(devolver(user(), 'uid-user', 'uid-user', 1, 2700));
});

test('outro usuário não devolve; a gestão pode encerrar', async () => {
  await prepararViatura();
  await cautelar(user(), 'uid-user');
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'usuarios', 'uid-outro'), { numero: '9', nomeGuerra: 'Outro', curso: 'CFO', turma: '-', email: 'o@x.com', perfil: 'usuario', situacao: 'ativo' });
  });
  await assertFails(devolver(ctx('uid-outro', 'o@x.com'), 'uid-user', 'uid-outro'));
  await assertSucceeds(devolver(gestor(), 'uid-user', 'uid-gestor'));
});

test('usuário lê só as próprias cautelas; gestão lê todas', async () => {
  await prepararViatura();
  await cautelar(user(), 'uid-user');
  await assertSucceeds(getDoc(doc(user(), 'cautelas', 'c1')));
  await assertSucceeds(getDocs(collection(gestor(), 'cautelas')));
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'usuarios', 'uid-outro'), { numero: '9', nomeGuerra: 'Outro', curso: 'CFO', turma: '-', email: 'o@x.com', perfil: 'usuario', situacao: 'ativo' });
  });
  await assertFails(getDoc(doc(ctx('uid-outro', 'o@x.com'), 'cautelas', 'c1')));
});

test('ninguém apaga cautela', async () => {
  await prepararViatura();
  await cautelar(user(), 'uid-user');
  await assertFails(deleteDoc(doc(admin(), 'cautelas', 'c1')));
});

// ---- reservas ----

const MEIA = 1800000;
const daqui = (h) => Math.ceil((Date.now() + h * 3600e3) / MEIA) * MEIA;
async function viaturaAtiva() {
  await env.withSecurityRulesDisabled(async (c) => {
    await setDoc(doc(c.firestore(), 'viaturas', 'vtr-1'), { prefixo: '1', situacao: 'ativa', prioridade: 1 });
  });
}
function lote(db, uid, nome, ini, fim, id = 'r-' + uid + '-' + ini) {
  const b = writeBatch(db);
  b.set(doc(db, 'reservas', id), { vtrId: 'vtr-1', vtrPrefixo: '1', userId: uid, userNome: nome, missao: 'Teste',
    inicio: Timestamp.fromMillis(ini), fim: Timestamp.fromMillis(fim), situacao: 'ativa', criadaEm: serverTimestamp() });
  for (let t = ini; t < fim; t += MEIA) {
    b.set(doc(db, 'reservaBlocos', 'vtr-1_' + t), { vtrId: 'vtr-1', t: Timestamp.fromMillis(t), reservaId: id, userId: uid, liberaEm: Timestamp.fromMillis(ini + MEIA) });
  }
  return b;
}

test('reserva com os blocos de 30 min é aceita; horário já reservado é recusado', async () => {
  await viaturaAtiva();
  const ini = daqui(3), fim = ini + 4 * MEIA;
  await assertSucceeds(lote(user(), 'uid-user', 'Cad. User', ini, fim).commit());
  await assertFails(lote(gestor(), 'uid-gestor', 'Cad. Gestor', ini + MEIA, fim + MEIA).commit());
  await assertSucceeds(lote(gestor(), 'uid-gestor', 'Cad. Gestor', fim, fim + 2 * MEIA).commit());
});

test('reserva fora da meia hora, longa demais ou sem o primeiro bloco é recusada', async () => {
  await viaturaAtiva();
  const ini = daqui(3);
  await assertFails(lote(user(), 'uid-user', 'Cad. User', ini + 60000, ini + 4 * MEIA).commit());
  await assertFails(lote(user(), 'uid-user', 'Cad. User', ini, ini + 50 * MEIA).commit());
  await assertFails(setDoc(doc(user(), 'reservas', 'sozinha'), { vtrId: 'vtr-1', vtrPrefixo: '1', userId: 'uid-user', userNome: 'Cad. User',
    missao: 'Teste', inicio: Timestamp.fromMillis(ini), fim: Timestamp.fromMillis(ini + MEIA), situacao: 'ativa', criadaEm: serverTimestamp() }));
});

test('quem reservou cancela e solta o horário; outro usuário não cancela; gestão cancela com motivo', async () => {
  await viaturaAtiva();
  const ini = daqui(3), fim = ini + 2 * MEIA, id = 'r-uid-user-' + ini;
  await lote(user(), 'uid-user', 'Cad. User', ini, fim).commit();
  await assertFails(updateDoc(doc(gestor(), 'reservas', id), { situacao: 'cancelada', canceladaPor: 'uid-gestor', canceladaEm: serverTimestamp() }));
  await assertSucceeds(updateDoc(doc(gestor(), 'reservas', id), { situacao: 'cancelada', canceladaPor: 'uid-gestor', canceladaEm: serverTimestamp(), motivoCancelamento: 'Missão do comando' }));
  const ini2 = daqui(6), id2 = 'r-uid-user-' + ini2;
  await lote(user(), 'uid-user', 'Cad. User', ini2, ini2 + MEIA).commit();
  const b = writeBatch(user());
  b.update(doc(user(), 'reservas', id2), { situacao: 'cancelada', canceladaPor: 'uid-user', canceladaEm: serverTimestamp() });
  b.update(doc(user(), 'reservaBlocos', 'vtr-1_' + ini2), { liberaEm: serverTimestamp() });
  await assertSucceeds(b.commit());
  await assertSucceeds(lote(gestor(), 'uid-gestor', 'Cad. Gestor', ini2, ini2 + MEIA).commit());
});

// ---- cautela em duas etapas: chave e vistoria (versão 0.6) ----
function cautelarChave(db, uid, seq = 1) {
  const lote = writeBatch(db);
  const id = 'c' + seq;
  lote.set(doc(db, 'contadores', 'cautelas'), { ultimo: seq });
  lote.set(doc(db, 'cautelas', id), {
    seq, numero: 'C-' + String(seq).padStart(4, '0'), vtrId: 'vtr-17692', vtrPrefixo: '17692', userId: uid, userNome: 'Cad. User',
    missao: 'Condução ao HPM', justificativa: null, saida: serverTimestamp(), previsao: emHoras(2),
    assinaturaSaida: { metodo: 'senha', em: serverTimestamp() }, situacao: 'aberta', etapa: 'chave'
  });
  lote.update(doc(db, 'viaturas', 'vtr-17692'), { cautelaAtual: id, atualizadoEm: serverTimestamp() });
  lote.update(doc(db, 'usuarios', uid), { cautelaAtual: id });
  return lote.commit();
}
function vistoriar(db, seq = 1, kmV = 2749) {
  const lote = writeBatch(db);
  lote.update(doc(db, 'cautelas', 'c' + seq), { etapa: 'em_uso', kmSaida: kmV, combSaida: 3, divergenciaKm: null, vistoriaEm: serverTimestamp() });
  lote.update(doc(db, 'viaturas', 'vtr-17692'), { kmAtual: kmV, combNivel: 3, atualizadoEm: serverTimestamp() });
  return lote.commit();
}
function cancelarChave(db, uid, quem, seq = 1) {
  const lote = writeBatch(db);
  lote.update(doc(db, 'cautelas', 'c' + seq), { situacao: 'cancelada', canceladaEm: serverTimestamp(), motivoCancelamento: 'Desistiu antes do uso', encerradaPor: quem });
  lote.update(doc(db, 'viaturas', 'vtr-17692'), { cautelaAtual: null, atualizadoEm: serverTimestamp() });
  lote.update(doc(db, 'usuarios', uid), { cautelaAtual: null });
  return lote.commit();
}

test('duas etapas: chave, vistoria e devolução', async () => {
  await prepararViatura();
  await assertSucceeds(cautelarChave(user(), 'uid-user'));
  await assertFails(devolver(user(), 'uid-user', 'uid-user'));          // sem vistoria não devolve
  await assertFails(vistoriar(gestor()));                                 // vistoria só do dono
  await assertSucceeds(vistoriar(user()));
  await assertFails(vistoriar(user()));                                   // vistoria uma vez só
  await assertSucceeds(devolver(user(), 'uid-user', 'uid-user'));
});

test('duas etapas: a 1ª não grava KM; desistir solta viatura e militar', async () => {
  await prepararViatura();
  const lote = writeBatch(user());
  lote.set(doc(user(), 'contadores', 'cautelas'), { ultimo: 1 });
  lote.set(doc(user(), 'cautelas', 'c1'), { seq: 1, numero: 'C-0001', vtrId: 'vtr-17692', vtrPrefixo: '17692', userId: 'uid-user', userNome: 'Cad. User',
    missao: 'Condução', justificativa: null, saida: serverTimestamp(), previsao: emHoras(2), kmSaida: 1, combSaida: 1,
    assinaturaSaida: { metodo: 'senha', em: serverTimestamp() }, situacao: 'aberta', etapa: 'chave' });
  lote.update(doc(user(), 'viaturas', 'vtr-17692'), { cautelaAtual: 'c1', atualizadoEm: serverTimestamp() });
  lote.update(doc(user(), 'usuarios', 'uid-user'), { cautelaAtual: 'c1' });
  await assertFails(lote.commit());
  await assertSucceeds(cautelarChave(user(), 'uid-user'));
  await assertSucceeds(cancelarChave(user(), 'uid-user', 'uid-user'));
  await assertSucceeds(cautelarChave(gestor(), 'uid-gestor', 2));
});

test('duas etapas: gestão cancela chave sem vistoria; depois da vistoria não cancela', async () => {
  await prepararViatura();
  await cautelarChave(user(), 'uid-user');
  await vistoriar(user());
  await assertFails(cancelarChave(gestor(), 'uid-user', 'uid-gestor'));
});

// ---- turmas e pelotões ----
const turma = (uid, extra = {}) => ({ curso: 'CFO', ano: 1, anos: 2, sufixo: '2', proxima: '2027-07', situacao: 'ativa', atualizadoPor: uid, atualizadoEm: serverTimestamp(), ...extra });

test('cadastro exige turma ativa do curso e pelotão da lista', async () => {
  await assertFails(criarPendente(novato(), { turmaId: 't9' }));
  await assertFails(criarPendente(novato(), { turmaId: 'nao-existe' }));
  await assertFails(criarPendente(novato(), { pelotao: 'Eco' }));
  await assertFails(criarPendente(novato(), { curso: 'CHOE' }));
});

test('só a gestão cria e avança turma; turma encerrada não volta', async () => {
  await assertFails(setDoc(doc(user(), 'turmas', 't2'), turma('uid-user')));
  await assertSucceeds(setDoc(doc(gestor(), 'turmas', 't2'), turma('uid-gestor')));
  await assertFails(setDoc(doc(gestor(), 'turmas', 't3'), turma('uid-gestor', { ano: 3 })));
  const avanca = (db, uid, id) => updateDoc(doc(db, 'turmas', id), { ano: 2, proxima: null, atualizadoPor: uid, atualizadoEm: serverTimestamp() });
  await assertFails(avanca(user(), 'uid-user', 't1'));
  await assertSucceeds(avanca(gestor(), 'uid-gestor', 't1'));
  await assertFails(avanca(gestor(), 'uid-gestor', 't9'));
});

test('militar informa a turma uma vez e depois só troca o pelotão', async () => {
  const eu = doc(user(), 'usuarios', 'uid-user');
  await assertSucceeds(updateDoc(eu, { turma: deleteField(), turmaId: 't1', pelotao: 'Alfa', pelotaoEm: serverTimestamp() }));
  await assertSucceeds(updateDoc(eu, { pelotao: 'Bravo', pelotaoAnterior: 'Alfa', pelotaoEm: serverTimestamp() }));
  await assertFails(updateDoc(eu, { pelotao: 'Delta', pelotaoAnterior: 'Alfa', pelotaoEm: serverTimestamp() }));
  await assertFails(updateDoc(eu, { turmaId: 't9' }));
  await assertFails(updateDoc(eu, { nomeGuerra: 'Outro' }));
});

test('gestor corrige dados de usuário, não de administrador', async () => {
  const corrige = (id) => updateDoc(doc(gestor(), 'usuarios', id), { turma: deleteField(), turmaId: 't1', pelotao: 'Alfa', nomeGuerra: 'Certo', corrigidoPor: 'uid-gestor', corrigidoEm: serverTimestamp() });
  await assertSucceeds(corrige('uid-user'));
  await assertFails(corrige('uid-admin'));
});

test('oficial antigo informa EsFO ou APMG uma única vez', async () => {
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'usuarios', 'uid-user'), { curso: 'OFICIAL', posto: 'Cap', turma: 'Coordenação' }));
  const eu = doc(user(), 'usuarios', 'uid-user');
  await assertFails(updateDoc(eu, { orgao: 'OUTRO' }));
  await assertFails(updateDoc(eu, { orgao: 'ESFO', posto: 'Cel' }));
  await assertSucceeds(updateDoc(eu, { orgao: 'ESFO' }));
  await assertFails(updateDoc(eu, { orgao: 'APMG' }));
});
