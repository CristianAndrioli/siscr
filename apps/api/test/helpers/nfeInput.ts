import type { BuildNfeXmlInput } from '../../src/lib/nfe/buildNfeXml'

export const CHAVE_NFE_TESTE = '35261114605209000193550010000000121000000123'

export function nfeInput(over: Partial<BuildNfeXmlInput> = {}): BuildNfeXmlInput {
  return {
    chave44: CHAVE_NFE_TESTE,
    ide: {
      cUF: '35', cNF: '00000012', natOp: 'Venda de mercadorias', mod: '55', serie: '1', nNF: '12',
      dhEmi: '2026-11-29T10:00:00-03:00', tpNF: '1', idDest: '1', cMunFG: '3550308', tpImp: '1',
      tpEmis: '1', cDV: '3', tpAmb: '2', finNFe: '1', indFinal: '1', indPres: '1', verProc: 'SISCR1.0',
    },
    emit: {
      cnpj: '14.605.209/0001-93', razaoSocial: 'Empresa Teste LTDA', nomeFantasia: 'Empresa Teste', ie: '123.456.789.110',
      crt: '1', logradouro: 'Rua A', numero: '10', bairro: 'Centro', codigoMunicipio: '3550308',
      cidade: 'São Paulo', uf: 'sp', cep: '01310-100',
    },
    dest: {
      tipo: 'PJ', nome: 'Cliente & Cia', cpfCnpj: '11.222.333/0001-81', indIeDest: '9', logradouro: 'Av B',
      numero: '200', bairro: 'Bela Vista', codigoMunicipio: '3550308', cidade: 'São Paulo', uf: 'SP', cep: '01310200',
    },
    itens: [
      { nItem: 1, cProd: 'P1', descricao: 'Produto 1', ncm: '8471.30.12', cfop: '5102', unidade: 'UN', quantidade: 2,
        valorUnitario: 50, desconto: 0, valorTotal: 100, origem: 0, icmsCsosn: '102', pisCst: '07', cofinsCst: '07' },
      { nItem: 2, cProd: 'P2', descricao: 'Produto 2', ncm: '84713012', cfop: '5102', unidade: 'CX', quantidade: 1,
        valorUnitario: 30, desconto: 5, valorTotal: 25, origem: 1 },
    ],
    modFrete: 9,
    formaPagamento: '1',
    valorTotalNota: 125,
    valorDescontoGlobal: 0,
    respTec: { cnpj: '14605209000193', contato: 'Suporte SISCR', email: 'suporte@siscr.com.br', fone: '1130000000' },
    ...over,
  }
}
