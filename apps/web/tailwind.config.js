const escala = (nome, passos) =>
  Object.fromEntries(passos.map((p) => [p, `rgb(var(--${nome}-${p}) / <alpha-value>)`]))

const PASSOS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        // Uma família só. A hierarquia vem de peso e largura (eixo `wdth`, ver
        // `.valor` em index.css), não de uma segunda fonte.
        display: ['Archivo', 'system-ui', 'sans-serif'],
        sans: ['Archivo', 'system-ui', 'sans-serif'],
        // Só para o que é código de verdade: XML, chave de acesso, log.
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      colors: {
        // Valores em src/index.css (:root e .dark).
        brand: escala('brand', PASSOS),  // azul-carbono: ação, seleção e links
        slate: escala('slate', PASSOS),  // neutros; 400 a 600 clareiam no escuro
        // Semânticas com a mesma temperatura da marca.
        emerald: {
          50: '#eff8f4', 100: '#daf0e6', 200: '#b4e0cc', 300: '#82caab', 400: '#4daf87', 500: '#1f8a65',
          600: '#1c7757', 700: '#17624a', 800: '#154e3c', 900: '#113f32', 950: '#08241c',
        },
        red: {
          50: '#fdf3f0', 100: '#fbe3dd', 200: '#f5c5ba', 300: '#eb9c8b', 400: '#e07a63', 500: '#c9472f',
          600: '#b23a28', 700: '#922e20', 800: '#78281e', 900: '#5a2219', 950: '#330f0a',
        },
        amber: {
          50: '#fffae8', 100: '#fdf1c4', 200: '#fae48c', 300: '#f5d14f', 400: '#edbe27', 500: '#d6a30f',
          600: '#a07507', 700: '#7c590a', 800: '#674810', 900: '#4f3811', 950: '#2b1d06',
        },
        // Barra superior e painéis de entrada.
        carbono: { DEFAULT: '#1a2650', claro: '#25346a', linha: '#34457f' },
        // Entrada e saída de dinheiro (par validado para daltonismo nos gráficos).
        positive: { DEFAULT: '#1c7757', dark: '#4daf87' },
        negative: { DEFAULT: '#b23a28', dark: '#e07a63' },
      },
      borderRadius: {
        sm: '2px',
        DEFAULT: '3px',
        md: '4px',
        lg: '5px',
        xl: '6px',
        '2xl': '8px',
        card: '6px',
        tile: '6px',
        control: '5px',
      },
      boxShadow: {
        sm: 'none',
        card: 'none',
        pop: '0 12px 32px -8px rgb(13 17 27 / 0.28), 0 2px 6px -2px rgb(13 17 27 / 0.12)',
      },
      animation: {
        'fade-in': 'fadeIn 0.2s ease-out',
      },
      keyframes: {
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
      },
    },
  },
  plugins: [],
}
