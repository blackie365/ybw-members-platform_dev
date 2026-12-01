const { FlatCompat } = require('@eslint/eslintrc');

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

module.exports = [
  {
    ignores: ['.next/**', '.next-flipbook/**', '.vercel/**', 'node_modules/**', '.trae*/**'],
  },
  ...compat.extends('next/core-web-vitals'),
  {
    name: 'project-overrides',
    rules: {
      'react-hooks/immutability': 'off',
      'react-hooks/purity': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off',
    },
  },
];
