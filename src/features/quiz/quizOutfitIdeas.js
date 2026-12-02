// Each weather answer is shown with real pieces from the sample closet.
const IDEAS = {
  'light-layers': ['top-white-poplin', 'layer-overshirt', 'bottom-cream-trousers', 'shoes-loafers'],
  'warm-layers': ['top-navy-henley', 'layer-fleece', 'bottom-dark-denim', 'shoes-oxford'],
  'coat-and-boots': ['top-rose-knit', 'layer-suede-jacket', 'bottom-black-trousers', 'shoes-boots'],
  'shorts-light-top': ['top-cream-shirt', 'bottom-tailored-shorts', 'shoes-white-sneakers'],
  'light-and-breezy': ['top-blue-oxford', 'bottom-cream-trousers', 'shoes-cream-sneakers'],
  'shorts-and-tee': ['top-black-tee', 'bottom-navy-shorts', 'shoes-court'],
  'light-coverage': ['top-white-poplin', 'bottom-cream-trousers', 'shoes-loafers'],
  'more-coverage': ['top-black-shirt', 'bottom-black-trousers', 'shoes-oxford'],
  'waterproof-layers': ['top-slate-tee', 'layer-rain', 'bottom-dark-denim', 'shoes-boots'],
  'umbrella-and-everyday': ['top-slate-tee', 'bottom-dark-denim', 'shoes-white-sneakers'],
  'minimal-extra': ['top-teal-tee', 'bottom-dark-denim', 'shoes-court'],
};

/** The sample-closet pieces that illustrate one quiz answer. Never changes the answers. */
function quizOutfitIdea(optionId, closet) {
  const ids = IDEAS[optionId] || [];
  return ids.map((id) => closet.find((item) => item.id === id)).filter(Boolean);
}
module.exports = { IDEAS, quizOutfitIdea };
