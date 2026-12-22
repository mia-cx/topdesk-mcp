<!-- A TOPdesk host that a narrow screen breaks before its domain, not in the middle of a word. -->
<script lang="ts">
  let { host }: { host: string } = $props();
  let dot = $derived(host.indexOf("."));
</script>

{host.slice(0, dot)}<wbr />{host.slice(dot)}
