// Pick an order to read its plan, then confirm it. Nothing here runs a real command.
// The page is complete without this file; it opens on the Publish plan.
const telegraph = document.querySelector('.stage .telegraph');
if (telegraph) {
	const orders = [...telegraph.querySelectorAll('.orders button')];
	const wheel = document.querySelector('.stage .wheel');
	const [state, plan] = telegraph.querySelectorAll('.order p > *');
	const confirm = telegraph.querySelector('.order button');
	let picked = orders.find((order) => order.getAttribute('aria-pressed') === 'true');
	const show = (confirmed) => {
		telegraph.classList.toggle('confirmed', confirmed);
		state.textContent = confirmed ? 'Confirmed' : 'The plan. Nothing has run yet.';
		plan.textContent = picked.dataset.plan;
		confirm.textContent = confirmed ? 'Back to the plan' : 'Confirm';
		wheel.style.setProperty('--turn', `${Number(picked.dataset.turn) + (confirmed ? 360 : 0)}deg`);
		for (const order of orders) order.setAttribute('aria-pressed', String(order === picked));
	};
	for (const order of orders) order.addEventListener('click', () => { picked = order; show(false); });
	confirm.addEventListener('click', () => show(!telegraph.classList.contains('confirmed')));
}
