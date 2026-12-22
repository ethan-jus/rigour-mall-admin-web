<template>
  <section class="panel">
    <div class="toolbar">
      <span class="toolbar-title" aria-hidden="true">OPERATIONS · 操作区</span>
      <span class="spacer" aria-hidden="true"></span>
      <slot />
    </div>
  </section>
</template>

<style scoped>
.toolbar { border-bottom: 0; border-radius: 15px; }
.toolbar-title { font-size: 10.5px; letter-spacing: .14em; color: var(--text-3); }
</style>
