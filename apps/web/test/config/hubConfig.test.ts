import { describe, expect, it } from 'vitest';
import { HUB_MODULES, SIDEBAR_SECTIONS, gruposVisiveis, moduleForPath } from '../../src/config/hubConfig';
import { COMMAND_PALETTE_ITEMS } from '../../src/components/commandPalette/registry';

const telas = Object.values(HUB_MODULES).flatMap(mod => mod.groups.flatMap(g => g.items.map(item => ({ mod: mod.key, ...item }))));
const rotulos = (key: string, acesso: string[]) =>
  gruposVisiveis(HUB_MODULES[key], k => acesso.includes(k)).flatMap(g => g.items.map(i => i.label));

describe('módulos do menu', () => {
  it('cada tela aparece em um módulo só', () => {
    const urls = telas.map(t => t.to);
    expect(urls.filter((u, i) => urls.indexOf(u) !== i)).toEqual([]);
  });

  it('todo módulo está na lateral, menos Configurações, que fica na barra superior', () => {
    const naLateral = SIDEBAR_SECTIONS.flatMap(s => s.items).filter(i => i.modulo).map(i => i.key);
    expect([...naLateral, 'configuracoes'].sort()).toEqual(Object.keys(HUB_MODULES).sort());
  });

  it('a tela aberta acende o módulo que a lista, mesmo com a URL antiga', () => {
    for (const t of telas) expect(moduleForPath(t.to)?.key).toBe(t.mod);
    expect(moduleForPath('/faturamento/nf-venda/nova')?.key).toBe('vendas');
    expect(moduleForPath('/vendas-crm/pedidos/123')?.key).toBe('vendas');
    expect(moduleForPath('/vendas-crm/funil/novo')?.key).toBe('crm');
    expect(moduleForPath('/entrada/notas/novo')?.key).toBe('compras');
    expect(moduleForPath('/cadastros/pessoas/123')?.key).toBe('cadastros');
    expect(moduleForPath('/perfil')).toBeNull();
  });

  it('quem emite nota sem acesso a Configurações vê só a emissão de notas', () => {
    expect(rotulos('configuracoes', ['faturamento'])).toEqual(['Emissão de NF-e', 'Emissão de NFS-e']);
    expect(rotulos('configuracoes', ['estoque'])).toEqual([]);
    expect(rotulos('cadastros', ['cadastros'])).not.toContain('Tabela NCM');
  });

  it('a busca acha todas as telas, com ids únicos', () => {
    const paths = COMMAND_PALETTE_ITEMS.map(i => i.path);
    expect(telas.filter(t => !paths.includes(t.to))).toEqual([]);
    expect(new Set(COMMAND_PALETTE_ITEMS.map(i => i.id)).size).toBe(COMMAND_PALETTE_ITEMS.length);
  });
});
