const T_CALLEES = /^(t|tr|tx|tc|tn|tnx)$/;

function isStaticHtml(n) {
  if (!n) return false;
  switch (n.type) {
    case 'Literal': return true;
    case 'TemplateLiteral': return n.expressions.length === 0;
    case 'BinaryExpression': return n.operator === '+' && isStaticHtml(n.left) && isStaticHtml(n.right);
    case 'ConditionalExpression': return isStaticHtml(n.consequent) && isStaticHtml(n.alternate);
    case 'CallExpression':
      return n.callee.type === 'Identifier' && T_CALLEES.test(n.callee.name) && n.callee.name !== 'tn' && n.callee.name !== 'tnx' &&
        n.arguments.length >= 1 && n.arguments.every((a) => a.type === 'Literal');
    default: return false;
  }
}

export const htmlSinkRule = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    return {
      AssignmentExpression(node) {
        const prop = node.left.type === 'MemberExpression' && !node.left.computed ? node.left.property.name : '';
        if ((prop === 'innerHTML' || prop === 'outerHTML') && !isStaticHtml(node.right)) {
          context.report({ node, message: 'Affectation HTML non littérale : utiliser textContent ou l’API DOM, ou échapper avec escapeHtml (src/data/format.ts) et justifier par un eslint-disable.' });
        }
      },
      CallExpression(node) {
        if (node.callee.type === 'MemberExpression' && !node.callee.computed && node.callee.property.name === 'insertAdjacentHTML') {
          context.report({ node, message: 'insertAdjacentHTML : utiliser l’API DOM, ou échapper avec escapeHtml (src/data/format.ts) et justifier par un eslint-disable.' });
        }
      },
    };
  },
};

export default {
  meta: { name: 'laststream' },
  rules: { 'no-html-sink': htmlSinkRule },
};
