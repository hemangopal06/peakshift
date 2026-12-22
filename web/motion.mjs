// Keep content visible by default. Each panel animates once when it enters view.
const entrance =
  'IntersectionObserver' in window &&
  new IntersectionObserver(
    (entries, observer) => {
      let order = 0
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        target.style.setProperty('--delay', Math.min(order++, 3) * 55 + 'ms')
        target.classList.add('arrived')
        observer.unobserve(target)
      }
    },
    { rootMargin: '0px 0px 8px' },
  )

export function reveal(root) {
  if (!entrance) return
  if (root.id === 'workspace') {
    entrance.disconnect()
    root.querySelectorAll('.arrived').forEach((el) => el.classList.remove('arrived'))
  }
  const pending = []
  for (const card of root.querySelectorAll('.intro, .panel, .chartCard, .stack > .stats')) {
    if (!card.classList.contains('arrived') && !card.closest('[hidden]')) {
      // Avoid a frame of fully painted content before the observer runs.
      card.classList.add('awaiting')
      pending.push(card)
      entrance.observe(card)
    }
  }
  // Offscreen content should still be readable in full-page captures and print.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      pending.forEach((card) => card.classList.remove('awaiting'))
    }),
  )
}

export function stopReveals(root) {
  if (entrance) root.querySelectorAll('.panel').forEach((card) => entrance.unobserve(card))
}
