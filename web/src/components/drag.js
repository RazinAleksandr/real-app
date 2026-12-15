// A chat dragged by its row (the sidebar, the mobile layout's list): onto a project of its Space or General it moves
// there (Move to Project), onto a Space it moves to that Space (Move to Space), as the same items of its menu do.
import { useState } from 'react';
import { getState, assignProject, assignSpace } from '../state.js';
import { AGENT_DND } from '../lib.js';
import { canMoveProject } from '../menus.js';

// A drag over a row cannot read what is dragged, so the chat is kept here until the drag ends.
let dragged = null;
export function dragAgent(e, a) {
  e.dataTransfer.setData(AGENT_DND, a.id);
  e.dataTransfer.effectAllowed = 'move';
  dragged = a.id;
}
export function endDrag() {
  dragged = null;
}
const draggedChat = (e) => (e.dataTransfer.types.includes(AGENT_DND) && getState().agents.find((x) => x.id === dragged)) || null;

/** May the dragged chat go into this project (null: General)? Within its Space, and only when its folder does not
    decide the project (canMoveProject). */
export function takesChat(e, spaceId, projectId) {
  const a = draggedChat(e);
  return !!a && a.spaceId === spaceId && canMoveProject(a) && (a.projectId || null) !== projectId;
}
export function dropChat(e, projectId) {
  e.preventDefault();
  assignProject(dragged, projectId);
  endDrag();
}

/** A row or a chip that takes a dropped chat: [it is over it, the props]. Without `projectId` it is the Space itself. */
export function useChatDrop(space, projectId) {
  const [over, setOver] = useState(false);
  const whole = projectId === undefined;
  const takes = (e) => {
    if (!space || space.virtual) return false;
    if (!whole) return takesChat(e, space.id, projectId);
    const a = draggedChat(e);
    return !!a && a.spaceId !== space.id;
  };
  return [
    over,
    {
      onDragOver: (e) => {
        if (!takes(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      },
      onDragLeave: (e) => !e.currentTarget.contains(e.relatedTarget) && setOver(false),
      onDrop: (e) => {
        setOver(false);
        if (!takes(e)) return;
        if (!whole) return dropChat(e, projectId);
        e.preventDefault();
        assignSpace(dragged, space.id);
        endDrag();
      },
    },
  ];
}
