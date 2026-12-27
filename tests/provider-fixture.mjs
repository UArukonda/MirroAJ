// Only loaded by the isolated worker test. Never contact a provider.
globalThis.fetch = async (_, options) => {
  const { messages } = JSON.parse(options.body);
  const task = messages[0].content,
    items = JSON.parse(messages[1].content).items;
  const content = task.startsWith("Review")
    ? { comments: [{ id: items[0].id, body: "Add redundancy" }] }
    : task.startsWith("Group")
      ? { groups: [{ label: "Topic", ids: items.map((o) => o.id) }] }
      : task.startsWith("Design")
        ? { nodes: ["First", "Last"], edges: [[0, 1]] }
        : { summary: "Plan", actions: ["Test"] };
  return Response.json({
    choices: [{ message: { content: JSON.stringify(content) } }],
  });
};
